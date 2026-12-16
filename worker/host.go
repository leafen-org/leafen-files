//go:build wasip1

package main

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
)

// Part of Leafen's app platform SDK (Apache-2.0, sdk/platform/LICENSE in
// Leafen's source): `leafen app init` writes this file into a new app's
// worker/, and the app keeps its copy.
//
// How a worker reaches the platform (internal/platform): the Extism calling
// convention by hand, so it needs no other module, and the host functions —
// the app's own data, the server's services as its person, and notices.

//go:wasmimport extism:host/env input_length
func inputLength() uint64

//go:wasmimport extism:host/env input_load_u8
func inputLoadU8(offset uint64) uint32

//go:wasmimport extism:host/env alloc
func alloc(length uint64) uint64

//go:wasmimport extism:host/env store_u8
func storeU8(offset uint64, value uint32)

//go:wasmimport extism:host/env load_u8
func loadU8(offset uint64) uint32

//go:wasmimport extism:host/env store_u64
func storeU64(offset uint64, value uint64)

//go:wasmimport extism:host/env load_u64
func loadU64(offset uint64) uint64

//go:wasmimport extism:host/env length
func length(offset uint64) uint64

//go:wasmimport extism:host/env output_set
func outputSet(offset, length uint64)

//go:wasmimport extism:host/env error_set
func errorSet(offset uint64)

//go:wasmimport extism:host/user leafen_sql
func leafenSQL(offset uint64) uint64

//go:wasmimport extism:host/user leafen_call
func leafenCall(offset uint64) uint64

//go:wasmimport extism:host/user leafen_notify
func leafenNotify(offset uint64) uint64

//go:wasmimport extism:host/user leafen_people
func leafenPeople(offset uint64) uint64

//go:wasmimport extism:host/user leafen_relay
func leafenRelay(offset uint64) uint64

//go:wasmimport extism:host/user leafen_kv
func leafenKV(offset uint64) uint64

//go:wasmimport extism:host/user leafen_wait
func leafenWait(offset uint64) uint64

//go:wasmimport extism:host/user leafen_room_next
func leafenRoomNext(offset uint64) uint64

//go:wasmimport extism:host/user leafen_room_send
func leafenRoomSend(offset uint64) uint64

//go:wasmimport extism:host/user leafen_body_read
func leafenBodyRead(offset uint64) uint64

//go:wasmimport extism:host/user leafen_socket_open
func leafenSocketOpen(offset uint64) uint64

//go:wasmimport extism:host/user leafen_socket_write
func leafenSocketWrite(offset uint64) uint64

//go:wasmimport extism:host/user leafen_socket_read
func leafenSocketRead(offset uint64) uint64

//go:wasmimport extism:host/user leafen_socket_close
func leafenSocketClose(offset uint64) uint64

func store(data []byte) uint64 {
	// Eight bytes a call, then what is left: each call crosses to the host.
	offset, index := alloc(uint64(len(data))), 0
	for ; index+8 <= len(data); index += 8 {
		storeU64(offset+uint64(index), binary.LittleEndian.Uint64(data[index:]))
	}
	for ; index < len(data); index++ {
		storeU8(offset+uint64(index), uint32(data[index]))
	}
	return offset
}

func load(offset uint64) []byte {
	data, index := make([]byte, length(offset)), 0
	for ; index+8 <= len(data); index += 8 {
		binary.LittleEndian.PutUint64(data[index:], loadU64(offset+uint64(index)))
	}
	for ; index < len(data); index++ {
		data[index] = byte(loadU8(offset + uint64(index)))
	}
	return data
}

// told is what the platform tells an action besides its input.
type told struct {
	Input json.RawMessage `json:"input"`
	Now   string          `json:"now"`
	// Language is the person's language in Leafen ("en", "ko" …), for the
	// words a run for them writes them, its questions included.
	Language string `json:"language"`
	Person   *struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"person"`
	// Allowed is what the person lets the app do as them, by service.
	Allowed map[string]string `json:"allowed"`
	// Workspaces are those the app reaches as the person; Member says they
	// are one of its own people there — an owner, or a member kept to none of
	// its pages — and is nil from a server older than it.
	Workspaces []workspace `json:"workspaces"`
	// Organizations are where the app has a place for the person, for
	// callAsApp: an app that declares tables or events is told them.
	Organizations []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"organizations"`
	// Event is the change of the app's places an event's action was run
	// for: its rule's key, the organization, what changed, and when.
	Event *struct {
		Rule         string          `json:"rule"`
		Organization string          `json:"organization"`
		Change       json.RawMessage `json:"change"`
		At           string          `json:"at"`
	} `json:"event"`
	// From is where in a page the action was run from, what there is of it
	// — or, for the action a room's messages run (the manifest's realtime),
	// who sent the message: a person by their ID, or a guest, with the name
	// they go by.
	From struct {
		Page   string `json:"page"`
		Block  string `json:"block"`
		Row    string `json:"row"`
		Person string `json:"person"`
		Guest  string `json:"guest"`
		Name   string `json:"name"`
	} `json:"from"`
	// Room and Message are the room and the text a screen sent it, for the
	// action a room's messages run; empty for any other run.
	Room     string `json:"room"`
	Message  string `json:"message"`
	Schedule *struct {
		Key string `json:"key"`
		Due string `json:"due"`
	} `json:"schedule"`
}

// workspace is one of the person's workspaces the app reaches.
type workspace struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Member *bool  `json:"member"`
}

func readTold() told {
	data := make([]byte, inputLength())
	for index := range data {
		data[index] = byte(inputLoadU8(uint64(index)))
	}
	read := told{}
	_ = json.Unmarshal(data, &read)
	return read
}

// output answers the action, and fail refuses it with a sentence its person reads.
func output(value any) int32 {
	data, err := json.Marshal(value)
	if err != nil {
		return fail("The app's answer couldn't be written.")
	}
	outputSet(store(data), uint64(len(data)))
	return 0
}

func fail(message string) int32 {
	errorSet(store([]byte(message)))
	return 1
}

// ask sends a host function a request and reads its answer.
func ask(host func(uint64) uint64, request, answer any) error {
	payload, err := json.Marshal(request)
	if err != nil {
		return err
	}
	data := load(host(store(payload)))
	refused := struct {
		Error string `json:"error"`
	}{}
	if json.Unmarshal(data, &refused) == nil && refused.Error != "" {
		return errors.New(refused.Error)
	}
	return json.Unmarshal(data, answer)
}

// rows runs a query on the app's own data.
func rows(sql string, args ...any) ([][]json.RawMessage, error) {
	answer := struct {
		Rows [][]json.RawMessage `json:"rows"`
	}{}
	err := ask(leafenSQL, map[string]any{"sql": sql, "args": append([]any{}, args...), "kind": "query"}, &answer)
	return answer.Rows, err
}

// exec changes the app's own data, and change says how many rows it changed.
func exec(sql string, args ...any) error {
	_, err := change(sql, args...)
	return err
}

func change(sql string, args ...any) (int, error) {
	answer := struct {
		Changes int `json:"changes"`
	}{}
	err := ask(leafenSQL, map[string]any{"sql": sql, "args": append([]any{}, args...), "kind": "exec"}, &answer)
	return answer.Changes, err
}

// reply is what a service answered.
type reply struct {
	Status int             `json:"status"`
	Body   json.RawMessage `json:"body"`
}

// get reads from a service as the person.
func get(path string) (reply, error) {
	answer := reply{}
	err := ask(leafenCall, map[string]string{"method": "GET", "path": path}, &answer)
	return answer, err
}

// callAsApp asks the pages' API as the app's own account in its place in an
// organization — its tables there, which GET /api/leafen/v1/app-data maps,
// and nothing of anyone else's. A run for a person makes the place in one of
// their organizations first; one for no one reaches a place made already.
func callAsApp(organization, method, path string, body any) (reply, error) {
	answer := reply{}
	request := map[string]any{"as": "app", "organization": organization, "method": method, "path": path}
	if body != nil {
		request["body"] = body
	}
	err := ask(leafenCall, request, &answer)
	return answer, err
}

// callAsPerson asks the pages' API in the app's place in an organization as
// the run's person: its tables as they may use them and their own
// (perPerson), which GET /api/leafen/v1/app-data maps too. What asks them
// first answers status 202 and waits for their yes.
func callAsPerson(organization, method, path string, body any) (reply, error) {
	answer := reply{}
	request := map[string]any{"as": "app", "person": true, "organization": organization, "method": method, "path": path}
	if body != nil {
		request["body"] = body
	}
	err := ask(leafenCall, request, &answer)
	return answer, err
}

// notify tells the person the run is for, and tell someone else; pressing it
// opens the app's page at open.
func notify(title, text string) error { return tell("", title, text, "") }

func tell(person, title, text, open string) error {
	request := map[string]any{"title": title, "text": text, "open": open}
	if person != "" {
		request["people"] = []string{person}
	}
	return ask(leafenNotify, request, &struct{}{})
}

// mayUse says which of some people may use the app now.
func mayUse(people ...string) (map[string]bool, error) {
	answer := struct {
		May map[string]bool `json:"may"`
	}{}
	err := ask(leafenPeople, map[string]any{"people": people}, &answer)
	return answer.May, err
}

// relayed is what an outside address answered through Leafen.
type relayed struct {
	Status     int               `json:"status"`
	Headers    map[string]string `json:"headers"`
	Body       string            `json:"body"`
	BodyBase64 bool              `json:"bodyBase64"`
}

// relay calls an outside address under one the manifest lists in
// network.relay, through Leafen. A header may name {{secret:NAME}}, a secret
// the entry carries, which Leafen fills and masks where it comes back.
func relay(method, address string, headers map[string]string, body string) (relayed, error) {
	answer := relayed{}
	err := ask(leafenRelay, map[string]any{"method": method, "url": address, "headers": headers, "body": body}, &answer)
	return answer, err
}

// socketOpen opens a TCP or TLS address the manifest lists in
// network.sockets, through Leafen; host may be {{setting:KEY}}, the address
// the administrator sets.
func socketOpen(host string, port int, tls bool) (int, error) {
	answer := struct {
		Socket int `json:"socket"`
	}{}
	err := ask(leafenSocketOpen, map[string]any{"host": host, "port": port, "tls": tls}, &answer)
	return answer.Socket, err
}

// socketWrite sends bytes; {{credential:KEY.FIELD}} in them is the person's
// credential, which Leafen fills where the socket's entry names it.
func socketWrite(socket int, data []byte) error {
	return ask(leafenSocketWrite, map[string]any{"socket": socket, "data": base64.StdEncoding.EncodeToString(data)}, &struct{}{})
}

// socketRead waits up to waitMs for at most max bytes; closed says the
// other end closed it. A secret Leafen filled comes back as asterisks.
func socketRead(socket, max, waitMs int) ([]byte, bool, error) {
	answer := struct {
		Data   string `json:"data"`
		Closed bool   `json:"closed"`
	}{}
	if err := ask(leafenSocketRead, map[string]any{"socket": socket, "max": max, "waitMs": waitMs}, &answer); err != nil {
		return nil, false, err
	}
	data, err := base64.StdEncoding.DecodeString(answer.Data)
	return data, answer.Closed, err
}

// socketClose closes a socket; a run's sockets close when it ends anyway.
func socketClose(socket int) error {
	return ask(leafenSocketClose, map[string]any{"socket": socket}, &struct{}{})
}

// kv runs one command on the app's in-memory store (the manifest's kv):
// {"command": "SET", "key": "k", "value": "v", "ttl": 60}, "GET", "HSET" ….
func kv(request map[string]any) (json.RawMessage, error) {
	answer := struct {
		Result json.RawMessage `json:"result"`
	}{}
	err := ask(leafenKV, request, &answer)
	return answer.Result, err
}

// rest waits up to ms milliseconds (a minute at most) in an action the
// manifest marks longRunning, and says whether to stop now.
func rest(ms int) bool {
	answer := struct {
		Stop bool `json:"stop"`
	}{}
	if err := ask(leafenWait, map[string]any{"ms": ms}, &answer); err != nil {
		return true
	}
	return answer.Stop
}

// roomHeard is what a room's loop hears (the manifest's realtime.loop): the
// messages its people sent since, with who sent each — a person by their ID,
// a guest by their visit's, each with the name they go by — whether to stop
// now, and how many are in the room.
type roomHeard struct {
	Messages []string     `json:"messages"`
	Senders  []roomSender `json:"senders"`
	Stop     bool         `json:"stop"`
	Peers    int          `json:"peers"`
}

type roomSender struct {
	Person string `json:"person,omitempty"`
	Guest  string `json:"guest,omitempty"`
	Name   string `json:"name"`
}

// roomNext waits up to waitMs milliseconds (30 seconds at most) for what the
// room's people send, in the room's loop alone.
func roomNext(waitMs int) (roomHeard, error) {
	heard := roomHeard{}
	err := ask(leafenRoomNext, map[string]any{"waitMs": waitMs}, &heard)
	return heard, err
}

// roomSend tells everyone in the room, from the room's loop alone.
func roomSend(message string) error {
	return ask(leafenRoomSend, map[string]any{"message": message}, &struct{}{})
}

// bodyRead reads up to length bytes (a megabyte at most) at offset of the
// body an endpoint's run was told as bodyFile, and says whether it ends there.
func bodyRead(offset int64, length int) ([]byte, bool, error) {
	answer := struct {
		Data []byte `json:"data"`
		End  bool   `json:"end"`
	}{}
	err := ask(leafenBodyRead, map[string]any{"offset": offset, "length": length}, &answer)
	return answer.Data, answer.End, err
}
