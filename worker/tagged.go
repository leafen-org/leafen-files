//go:build wasip1

package main

import (
	"encoding/json"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	// tagWhole is the most files of a tag read all at once and put in order
	// here, each list of them taking a read of every hundred; a tag on more
	// is read along Leafen's own list, which takes fewer where a tag is on
	// so many.
	tagWhole = 1000
	// dataRows is how many rows one read of the app's data answers at most.
	dataRows = 1000
)

// spot is a file's place in the list's order: its time, then its block.
type spot struct {
	at    int64
	block string
}

func spotOf(each file) spot {
	at, _ := time.Parse(time.RFC3339Nano, each.UpdatedAt)
	return spot{at.UnixMilli(), each.BlockID}
}

// before says the list gives a before b: the newer first, and of two as new
// the greater block, as Leafen's list orders them.
func (a spot) before(b spot) bool {
	if a.at != b.at {
		return a.at > b.at
	}
	return a.block > b.block
}

// tagged reads the files of a tag the person can see, newest first among all
// of them, narrowed by kind, page and words as any list is. A tag on up to
// tagWhole files is read whole — its blocks a hundred at a time, as Leafen's
// list keeps those of them the person sees — and put in order here, however
// many reads that takes; a tag on more is read along Leafen's list, newest
// first, keeping its files, which reads least where a tag is on so many. The
// cursor says how it reads on: "k" and the last file given (its time and
// block), or "w" and Leafen's own cursor.
func tagged(in asked) (listed, error) {
	after, along, err := tagCursor(in.Cursor)
	if err != nil {
		return listed{}, err
	}
	if along == "" {
		count, err := rows(`SELECT count(*) FROM tags WHERE workspace_id = ? AND tag = ?`, in.Workspace, in.Tag)
		if err != nil {
			return listed{}, err
		}
		held := 0
		if len(count) > 0 {
			_ = json.Unmarshal(count[0][0], &held)
		}
		if held <= tagWhole {
			return taggedWhole(in, after)
		}
	}
	return taggedAlong(in, after, along)
}

// tagCursor reads a tag's cursor: the file the list gave last, or Leafen's
// cursor to read along its list from.
func tagCursor(cursor string) (*spot, string, error) {
	switch {
	case cursor == "":
		return nil, "", nil
	case strings.HasPrefix(cursor, "w") && len(cursor) > 1:
		return nil, cursor[1:], nil
	case strings.HasPrefix(cursor, "k"):
		at, block, found := strings.Cut(cursor[1:], ":")
		if ms, err := strconv.ParseInt(at, 10, 64); found && err == nil && block != "" {
			return &spot{ms, block}, "", nil
		}
	}
	return nil, "", refusal{code: "cursor"}
}

// taggedWhole reads every file of the tag the person sees, puts them in the
// list's order and gives a hundred of them, from after the cursor's.
func taggedWhole(in asked, after *spot) (listed, error) {
	blocks := []string{}
	// Blocks longer than any Leafen names are left in the data, unread.
	for offset := 0; offset <= tagWhole; offset += dataRows {
		found, err := rows(`SELECT block_id FROM tags WHERE workspace_id = ? AND tag = ?
			AND length(CAST(block_id AS BLOB)) <= ? ORDER BY block_id LIMIT ? OFFSET ?`,
			in.Workspace, in.Tag, maxBlock, dataRows, offset)
		if err != nil {
			return listed{}, err
		}
		for _, row := range found {
			var id string
			_ = json.Unmarshal(row[0], &id)
			if askable(id) {
				blocks = append(blocks, id)
			}
		}
		if len(found) < dataRows {
			break
		}
	}
	type placed struct {
		spot
		file
	}
	all, actors := []placed{}, []actor{}
	for start := 0; start < len(blocks); start += pageSize {
		query := narrowed(in)
		query["block"] = blocks[start:min(start+pageSize, len(blocks))]
		// A read of a hundred blocks answers them all; should one end
		// early, it reads on from where it ended.
		for reads := 0; reads < walkBudget; reads++ {
			got, err := read(in.Workspace, query)
			if err != nil {
				return listed{}, err
			}
			for _, each := range got.Documents {
				all = append(all, placed{spotOf(each), each})
			}
			actors = append(actors, got.Actors...)
			if got.NextCursor == "" {
				break
			}
			query.Set("cursor", got.NextCursor)
		}
	}
	sort.Slice(all, func(a, b int) bool { return all[a].before(all[b].spot) })
	from := 0
	if after != nil {
		from = sort.Search(len(all), func(index int) bool { return after.before(all[index].spot) })
	}
	kept := listed{Documents: []file{}}
	for _, each := range all[from:min(from+pageSize, len(all))] {
		kept.Documents = append(kept.Documents, each.file)
	}
	if from+pageSize < len(all) {
		last := all[from+pageSize-1].spot
		kept.NextCursor = "k" + strconv.FormatInt(last.at, 10) + ":" + last.block
	}
	kept.Actors = makers(kept.Documents, actors)
	return kept, nil
}

// taggedAlong reads Leafen's list on from its cursor and keeps the files the
// tag is on — those after the cursor's file, where one is given — until a
// hundred are kept or the run has read its share.
func taggedAlong(in asked, after *spot, along string) (listed, error) {
	query := narrowed(in)
	kept, actors := listed{Documents: []file{}}, []actor{}
	for reads := 0; reads < walkBudget; reads++ {
		if along != "" {
			query.Set("cursor", along)
		}
		got, err := read(in.Workspace, query)
		if err != nil {
			return listed{}, err
		}
		on, err := carrying(in.Workspace, in.Tag, got.Documents)
		if err != nil {
			return listed{}, err
		}
		for _, each := range got.Documents {
			if on[each.BlockID] && (after == nil || after.before(spotOf(each))) {
				kept.Documents = append(kept.Documents, each)
			}
		}
		actors = append(actors, got.Actors...)
		along = got.NextCursor
		if along == "" || len(kept.Documents) >= pageSize {
			break
		}
	}
	if along != "" {
		kept.NextCursor = "w" + along
	}
	kept.Actors = makers(kept.Documents, actors)
	return kept, nil
}

// carrying says which of the files the tag is on.
func carrying(workspace, tag string, files []file) (map[string]bool, error) {
	on := map[string]bool{}
	if len(files) == 0 {
		return on, nil
	}
	marks, args := make([]string, 0, len(files)), []any{workspace, tag}
	for _, each := range files {
		marks = append(marks, "?")
		args = append(args, each.BlockID)
	}
	found, err := rows(`SELECT block_id FROM tags WHERE workspace_id = ? AND tag = ? AND block_id IN (`+strings.Join(marks, ",")+`)`, args...)
	if err != nil {
		return nil, err
	}
	for _, row := range found {
		var block string
		_ = json.Unmarshal(row[0], &block)
		on[block] = true
	}
	return on, nil
}

// makers are the people who added the files given, each once.
func makers(files []file, actors []actor) []actor {
	made := map[string]bool{}
	for _, each := range files {
		made[each.CreatedBy] = true
	}
	kept := []actor{}
	for _, each := range actors {
		if made[each.UserID] {
			kept = append(kept, each)
			delete(made, each.UserID)
		}
	}
	return kept
}
