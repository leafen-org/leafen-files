//go:build wasip1

// File Collection's worker: the files in a workspace's pages that the person
// can see, read from Leafen as them each time, and the tags people put on
// them. The app keeps only tags, by the file's block — never a file's or a
// page's name — so what a person can't see shows them nothing.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"
)

const (
	// pageSize is how many files one read of Leafen's list answers.
	pageSize = 100
	// walkBudget bounds the reads of one run where Leafen can't narrow the
	// list itself, so a run ends within its time; a cursor reads on.
	walkBudget = 20
	maxTag     = 40
	maxTags    = 20
	// maxBlock is the longest block, in bytes, Leafen's list is asked for.
	maxBlock = 512
)

// documentKinds are the kinds Leafen names documents by.
var documentKinds = []string{"docx", "xlsx", "pptx", "pdf", "hwp", "hwpx"}

// file is a file as the person sees it: Leafen's own fields, and its tags.
type file struct {
	BlockID     string   `json:"blockId"`
	PageID      string   `json:"pageId"`
	FileID      string   `json:"fileId"`
	Name        string   `json:"name"`
	ContentType string   `json:"contentType"`
	Size        int64    `json:"size"`
	Kind        string   `json:"kind"`
	PageTitle   string   `json:"pageTitle"`
	PageIcon    string   `json:"pageIcon"`
	CreatedBy   string   `json:"createdBy"`
	UpdatedAt   string   `json:"updatedAt"`
	Tags        []string `json:"tags"`
}

type actor struct {
	UserID string `json:"userId"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
}

// listed is one read of Leafen's list of a workspace's files.
type listed struct {
	Documents  []file  `json:"documents"`
	NextCursor string  `json:"nextCursor"`
	Actors     []actor `json:"actors"`
}

// refusal is a refusal its person reads in their own language: a short
// code and the values its words take, such as a count. The screen words it
// from ui/locales ("refused"), and an agent reads the code as it is.
type refusal struct {
	code   string
	values map[string]any
}

func (r refusal) Error() string {
	answer := map[string]any{"refused": r.code}
	for name, value := range r.values {
		answer[name] = value
	}
	data, _ := json.Marshal(answer)
	return string(data)
}

// refuse refuses the action as {"refused": code, …values}.
func refuse(code string, values map[string]any) int32 {
	return fail(refusal{code, values}.Error())
}

// unread refuses an action whose files couldn't be read: by the refusal it
// met, or by saying so, with what went wrong for an agent or the app's record.
func unread(err error) int32 {
	var met refusal
	if errors.As(err, &met) {
		return fail(met.Error())
	}
	return refuse("unread", map[string]any{"detail": err.Error()})
}

type asked struct {
	Workspace string `json:"workspace"`
	Kind      string `json:"kind"`
	Tag       string `json:"tag"`
	Page      string `json:"page"`
	Q         string `json:"q"`
	Cursor    string `json:"cursor"`
	BlockID   string `json:"blockId"`
}

// mine reads the run's input, the person and the workspace it names, one the
// app reaches as them; where it isn't, why is the refusal's code.
func mine() (told, asked, string, bool) {
	t := readTold()
	in := asked{}
	_ = json.Unmarshal(t.Input, &in)
	if t.Person == nil || t.Person.ID == "" || strings.HasPrefix(t.Person.ID, "guest:") {
		return t, in, "signIn", false
	}
	for _, each := range t.Workspaces {
		if each.ID == in.Workspace {
			return t, in, "", true
		}
	}
	if len(t.Workspaces) == 0 {
		return t, in, "allowFirst", false
	}
	return t, in, "workspace", false
}

// read asks Leafen's list once, as the person; refused says Leafen doesn't
// take what was asked (a server that can't narrow the list that way yet).
func read(workspace string, query url.Values) (listed, bool, error) {
	query.Set("limit", fmt.Sprint(pageSize))
	answer, err := get("/api/leafen/v1/workspaces/" + url.PathEscape(workspace) + "/documents?" + query.Encode())
	if err != nil {
		return listed{}, false, err
	}
	if answer.Status == 400 {
		return listed{}, true, nil
	}
	// A page the person can't see (one a view was set to, since unshared)
	// holds no files for them: Leafen says no such page, as to anyone.
	if answer.Status == 404 && query.Get("page") != "" {
		return listed{Documents: []file{}, Actors: []actor{}}, false, nil
	}
	if answer.Status != 200 {
		return listed{}, false, fmt.Errorf("Leafen answered %d", answer.Status)
	}
	got := listed{}
	if err := json.Unmarshal(answer.Body, &got); err != nil {
		return listed{}, false, err
	}
	if got.Documents == nil {
		got.Documents = []file{}
	}
	if got.Actors == nil {
		got.Actors = []actor{}
	}
	return got, false, nil
}

// kinds is the list's kind for a kind the screen asks for: every kind, or
// one group of them.
func kinds(kind string) []string {
	switch kind {
	case "":
		return []string{"all"}
	case "document":
		return documentKinds
	default:
		return []string{kind}
	}
}

// workspaces answers the workspaces the app reaches for the person, to choose one.
//
//go:wasmexport workspaces
func workspaces() int32 {
	t := readTold()
	if t.Person == nil || t.Person.ID == "" || strings.HasPrefix(t.Person.ID, "guest:") {
		return refuse("signIn", nil)
	}
	answer := []map[string]string{}
	for _, each := range t.Workspaces {
		answer = append(answer, map[string]string{"id": each.ID, "name": each.Name})
	}
	return output(map[string]any{"workspaces": answer})
}

// list answers a page of the person's files, newest first, narrowed by
// kind, page, words or a tag, with each file's tags.
//
//go:wasmexport list
func list() int32 {
	_, in, why, ok := mine()
	if !ok {
		return refuse(why, nil)
	}
	var (
		got  listed
		only string
		err  error
	)
	if in.Tag != "" {
		got, err = tagged(in)
	} else {
		got, only, err = walk(in)
	}
	if err != nil {
		return unread(err)
	}
	if err := withTags(in.Workspace, got.Documents); err != nil {
		return refuse("tagsUnread", nil)
	}
	answer := map[string]any{"files": got.Documents, "nextCursor": got.NextCursor, "actors": got.Actors}
	if only != "" {
		answer["only"] = only
	}
	return output(answer)
}

// walk reads the list as Leafen narrows it; where this Leafen can't narrow
// it by kind or page, it reads documents alone, or walks the list and keeps
// the page's files, and says so in only.
func walk(in asked) (listed, string, error) {
	query := url.Values{"kind": kinds(in.Kind)}
	if in.Q != "" {
		query.Set("q", in.Q)
	}
	if in.Page != "" {
		query.Set("page", in.Page)
	}
	if in.Cursor != "" {
		query.Set("cursor", in.Cursor)
	}
	got, refused, err := read(in.Workspace, query)
	if err != nil || !refused {
		return got, "", err
	}
	// A Leafen that lists documents alone: those, for every kind or documents.
	if in.Kind != "" && in.Kind != "document" {
		return listed{Documents: []file{}, Actors: []actor{}}, "documents", nil
	}
	query.Del("kind")
	query.Del("page")
	if in.Page == "" {
		got, refused, err = read(in.Workspace, query)
		if refused {
			return listed{Documents: []file{}, Actors: []actor{}}, "documents", nil
		}
		return got, "documents", err
	}
	kept := listed{Documents: []file{}, Actors: []actor{}}
	for reads := 0; reads < walkBudget; reads++ {
		got, refused, err = read(in.Workspace, query)
		if err != nil || refused {
			return kept, "documents", err
		}
		for _, each := range got.Documents {
			if each.PageID == in.Page {
				kept.Documents = append(kept.Documents, each)
			}
		}
		kept.Actors = append(kept.Actors, got.Actors...)
		kept.NextCursor = got.NextCursor
		if got.NextCursor == "" || len(kept.Documents) >= pageSize {
			break
		}
		query.Set("cursor", got.NextCursor)
	}
	return kept, "documents", nil
}

// tagged reads the files of a tag the person can see: the tag's blocks, a
// hundred at a time, as Leafen's list keeps those of them the person sees —
// narrowed there by kind, page and words too, as any list is.
func tagged(in asked) (listed, error) {
	offset := 0
	if in.Cursor != "" {
		if _, err := fmt.Sscanf(in.Cursor, "t%d", &offset); err != nil || offset < 0 {
			return listed{}, refusal{code: "cursor"}
		}
	}
	kept := listed{Documents: []file{}, Actors: []actor{}}
	for reads := 0; reads < walkBudget; reads++ {
		blocks, err := rows(`SELECT block_id FROM tags WHERE workspace_id = ? AND tag = ? ORDER BY block_id LIMIT ? OFFSET ?`,
			in.Workspace, in.Tag, pageSize, offset)
		if err != nil {
			return listed{}, err
		}
		if len(blocks) == 0 {
			return kept, nil
		}
		query := url.Values{"kind": kinds(in.Kind)}
		for _, row := range blocks {
			var id string
			_ = json.Unmarshal(row[0], &id)
			if askable(id) {
				query.Add("block", id)
			}
		}
		if in.Q != "" {
			query.Set("q", in.Q)
		}
		if in.Page != "" {
			query.Set("page", in.Page)
		}
		offset += len(blocks)
		// A list asked for no block would be every file: none is asked.
		if query.Has("block") {
			got, refused, err := read(in.Workspace, query)
			if err != nil {
				return listed{}, err
			}
			if refused {
				return listed{}, refusal{code: "newer"}
			}
			kept.Documents = append(kept.Documents, got.Documents...)
			kept.Actors = append(kept.Actors, got.Actors...)
		}
		if len(blocks) < pageSize {
			return kept, nil
		}
		if len(kept.Documents) >= pageSize {
			break
		}
	}
	kept.NextCursor = fmt.Sprintf("t%d", offset)
	return kept, nil
}

// withTags puts on each file the tags it has.
func withTags(workspace string, files []file) error {
	if len(files) == 0 {
		return nil
	}
	at := map[string]int{}
	marks := make([]string, 0, len(files))
	args := []any{workspace}
	for index, each := range files {
		files[index].Tags = []string{}
		at[each.BlockID] = index
		marks = append(marks, "?")
		args = append(args, each.BlockID)
	}
	found, err := rows(`SELECT block_id, tag FROM tags WHERE workspace_id = ? AND block_id IN (`+strings.Join(marks, ",")+`) ORDER BY tag`, args...)
	if err != nil {
		return err
	}
	for _, row := range found {
		var block, tag string
		_ = json.Unmarshal(row[0], &block)
		_ = json.Unmarshal(row[1], &tag)
		if index, held := at[block]; held {
			files[index].Tags = append(files[index].Tags, tag)
		}
	}
	return nil
}

// tags answers the tags of the workspace on files the person can see, with
// how many of those files each is on, for choosing one.
//
//go:wasmexport tags
func tags() int32 {
	_, in, why, ok := mine()
	if !ok {
		return refuse(why, nil)
	}
	counts := map[string]int{}
	for offset := 0; offset/pageSize < walkBudget; offset += pageSize {
		found, err := rows(`SELECT block_id, tag FROM tags WHERE workspace_id = ? ORDER BY block_id LIMIT ? OFFSET ?`,
			in.Workspace, pageSize, offset)
		if err != nil {
			return refuse("tagsUnread", nil)
		}
		if len(found) == 0 {
			break
		}
		byBlock, query := map[string][]string{}, url.Values{"kind": kinds("")}
		for _, row := range found {
			var block, tag string
			_ = json.Unmarshal(row[0], &block)
			_ = json.Unmarshal(row[1], &tag)
			if !askable(block) {
				continue
			}
			if _, held := byBlock[block]; !held {
				query.Add("block", block)
			}
			byBlock[block] = append(byBlock[block], tag)
		}
		// A list asked for no block would be every file: none is asked.
		if query.Has("block") {
			got, refused, err := read(in.Workspace, query)
			if err != nil {
				return unread(err)
			}
			if refused {
				// A Leafen that can't say which of them the person sees: no tag is shown.
				return output(map[string]any{"tags": []any{}, "only": "documents"})
			}
			for _, each := range got.Documents {
				for _, tag := range byBlock[each.BlockID] {
					counts[tag]++
				}
			}
		}
		if len(found) < pageSize {
			break
		}
	}
	type counted struct {
		Tag   string `json:"tag"`
		Files int    `json:"files"`
	}
	answer := []counted{}
	for tag, count := range counts {
		answer = append(answer, counted{tag, count})
	}
	sort.Slice(answer, func(a, b int) bool { return answer[a].Tag < answer[b].Tag })
	return output(map[string]any{"tags": answer})
}

// askable says Leafen's list can be asked for the block: one that isn't
// blank and, without the spaces around it, as Leafen reads it, is at most
// maxBlock bytes. A block it can't be asked for is no file anybody sees — so
// a tag kept on one, as an earlier version could keep, shows nowhere, and
// none is put on one.
func askable(block string) bool {
	block = strings.TrimSpace(block)
	return block != "" && len(block) <= maxBlock
}

// sees says the person sees the file's block: Leafen's list answers it for
// them, and nothing else does.
func sees(in asked) (bool, error) {
	if !askable(in.BlockID) {
		return false, nil
	}
	got, refused, err := read(in.Workspace, url.Values{"kind": kinds(""), "block": {in.BlockID}})
	if err != nil || refused {
		return false, err
	}
	return len(got.Documents) == 1 && got.Documents[0].BlockID == in.BlockID, nil
}

// cleanTag is a tag as kept: its words on one line, 1 to 40 characters.
func cleanTag(raw string) (string, bool) {
	tag := strings.Join(strings.Fields(raw), " ")
	if tag == "" || len([]rune(tag)) > maxTag {
		return "", false
	}
	return tag, true
}

// tag puts a tag on a file the person sees.
//
//go:wasmexport tag
func tag() int32 {
	t, in, why, ok := mine()
	if !ok {
		return refuse(why, nil)
	}
	name, good := cleanTag(in.Tag)
	if !good {
		return refuse("tagLength", map[string]any{"count": maxTag})
	}
	if seen, err := sees(in); err != nil || !seen {
		return refuse("unseen", nil)
	}
	count, err := rows(`SELECT count(*) FROM tags WHERE workspace_id = ? AND block_id = ?`, in.Workspace, in.BlockID)
	if err != nil || len(count) == 0 {
		return refuse("tagsUnread", nil)
	}
	var held int
	_ = json.Unmarshal(count[0][0], &held)
	if held >= maxTags {
		return refuse("tagsMax", map[string]any{"count": maxTags})
	}
	if err := exec(`INSERT INTO tags (workspace_id, block_id, tag, added_by, added_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT DO NOTHING`, in.Workspace, in.BlockID, name, t.Person.ID, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return refuse("notKept", nil)
	}
	return output(map[string]any{"ok": true, "tag": name})
}

// untag takes a tag off a file the person sees.
//
//go:wasmexport untag
func untag() int32 {
	_, in, why, ok := mine()
	if !ok {
		return refuse(why, nil)
	}
	name, good := cleanTag(in.Tag)
	if !good {
		return refuse("nameTag", nil)
	}
	if seen, err := sees(in); err != nil || !seen {
		return refuse("unseen", nil)
	}
	if err := exec(`DELETE FROM tags WHERE workspace_id = ? AND block_id = ? AND tag = ?`, in.Workspace, in.BlockID, name); err != nil {
		return refuse("notTakenOff", nil)
	}
	return output(map[string]any{"ok": true})
}

func main() {}
