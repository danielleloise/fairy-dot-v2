package main

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math"
	mathrand "math/rand"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const maxRound = 180000
const minClickGap = 35

type spawnSpec struct {
	ID   int     `json:"id"`
	At   int     `json:"at"`
	Kind int     `json:"kind"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	VX   float64 `json:"vx"`
	VY   float64 `json:"vy"`
	Life int     `json:"life"`
}
type click struct {
	At int `json:"at"`
	X  int `json:"x"`
	Y  int `json:"y"`
}
type round struct {
	schedule                                                   []spawnSpec
	active                                                     []spawnSpec
	next, now, deadline, lives, score, streak, highest, caught int
	ended                                                      bool
}

var radii = [...]float64{24, 20, 24, 24, 24, 25}
var points = [...]int{10, 20, 50, 0, 0, 0}

func makeSchedule(seed int64) []spawnSpec {
	rng := mathrand.New(mathrand.NewSource(seed))
	out := []spawnSpec{}
	for at := 0; at < maxRound; {
		level := at / 15000
		common := 62 - level*5
		if common < 30 {
			common = 30
		}
		weights := []int{common, 20 + level*3, 6, 4, 4, 4 + level*2}
		total := 0
		for _, w := range weights {
			total += w
		}
		roll := rng.Intn(total)
		kind := 0
		for roll >= weights[kind] {
			roll -= weights[kind]
			kind++
		}
		speed := 65 + level*18
		if kind == 1 {
			speed = 150 + level*18
		}
		angle := rng.Float64() * 2 * math.Pi
		life := 3700 - level*250
		if kind == 2 {
			life = 2300 - level*250
		}
		if life < 1200 {
			life = 1200
		}
		out = append(out, spawnSpec{len(out) + 1, at, kind, float64(75 + rng.Intn(1131)), float64(215 + rng.Intn(431)), math.Cos(angle) * float64(speed), math.Sin(angle) * float64(speed), life})
		gap := 1700 - level*200
		if gap < 550 {
			gap = 550
		}
		at += gap
	}
	return out
}
func newRound(s []spawnSpec) *round { return &round{schedule: s, deadline: 60000, lives: 3} }
func bounce(p, v float64, dt int, lo, hi float64) float64 {
	span := hi - lo
	q := math.Mod(p-lo+v*float64(dt)/1000, 2*span)
	if q < 0 {
		q += 2 * span
	}
	if q > span {
		q = 2*span - q
	}
	return lo + q
}
func position(s spawnSpec, at int) (float64, float64) {
	return bounce(s.X, s.VX, at-s.At, 55, 1225), bounce(s.Y, s.VY, at-s.At, 200, 665)
}
func (g *round) advance(target int) {
	for !g.ended {
		event := g.deadline
		if g.next < len(g.schedule) && g.schedule[g.next].At < event {
			event = g.schedule[g.next].At
		}
		for _, s := range g.active {
			if s.At+s.Life < event {
				event = s.At + s.Life
			}
		}
		if event > target {
			g.now = target
			return
		}
		g.now = event
		if event >= g.deadline {
			g.ended = true
			return
		}
		keep := g.active[:0]
		for _, s := range g.active {
			if s.At+s.Life <= event {
				if s.Kind <= 2 {
					g.lives--
					g.streak = 0
				}
			} else {
				keep = append(keep, s)
			}
		}
		g.active = keep
		if g.lives <= 0 {
			g.lives = 0
			g.ended = true
			return
		}
		if g.next < len(g.schedule) && g.schedule[g.next].At == event {
			if len(g.active) < 4 {
				g.active = append(g.active, g.schedule[g.next])
			}
			g.next++
		}
	}
}
func (g *round) hit(e click) {
	for i := len(g.active) - 1; i >= 0; i-- {
		s := g.active[i]
		x, y := position(s, e.At)
		if math.Hypot(float64(e.X)-x, float64(e.Y)-y) > radii[s.Kind]+8 {
			continue
		}
		g.active = append(g.active[:i], g.active[i+1:]...)
		if s.Kind == 5 {
			g.score = max(0, g.score-15)
			g.streak = 0
			return
		}
		g.caught++
		g.streak++
		g.highest = max(g.highest, g.streak)
		switch s.Kind {
		case 3:
			g.deadline = min(maxRound, g.deadline+5000)
		case 4:
			g.lives = min(3, g.lives+1)
		default:
			mult := 10
			if g.streak >= 10 {
				mult = 20
			} else if g.streak >= 6 {
				mult = 15
			} else if g.streak >= 3 {
				mult = 12
			}
			g.score += (points[s.Kind]*mult + 5) / 10
		}
		return
	}
	g.streak = 0
}
func replay(s []spawnSpec, events []click, endedAt int) (*round, error) {
	if endedAt < 0 || endedAt > maxRound || len(events) > 6000 {
		return nil, errors.New("invalid duration or event count")
	}
	g := newRound(s)
	last := -minClickGap
	for _, e := range events {
		if e.At-last < minClickGap || e.At < 0 || e.At > endedAt || e.X < 0 || e.X > 1280 || e.Y < 0 || e.Y > 720 {
			return nil, errors.New("invalid click")
		}
		g.advance(e.At)
		if g.ended {
			return nil, errors.New("click after round ended")
		}
		g.hit(e)
		last = e.At
	}
	g.advance(endedAt)
	if !g.ended || g.now != endedAt {
		return nil, errors.New("round not finished at reported time")
	}
	return g, nil
}
func (a app) playerID(r *http.Request) (string, error) {
	c, err := r.Cookie("fairy_session")
	if err != nil || len(c.Value) != 64 {
		return "", errors.New("no session")
	}
	var id string
	err = a.db.QueryRow(r.Context(), `SELECT id::text FROM players WHERE session_token_hash=$1`, hash(c.Value)).Scan(&id)
	return id, err
}
func (a app) startGame(w http.ResponseWriter, r *http.Request) {
	id, err := a.playerID(r)
	if err != nil {
		fail(w, 401, "Player session required")
		return
	}
	tx, err := a.db.Begin(r.Context())
	if err != nil {
		fail(w, 503, "Cannot start round")
		return
	}
	defer tx.Rollback(r.Context())
	var locked string
	if tx.QueryRow(r.Context(), `SELECT id::text FROM players WHERE id=$1 FOR UPDATE`, id).Scan(&locked) != nil {
		fail(w, 503, "Cannot start round")
		return
	}
	var count int
	if tx.QueryRow(r.Context(), `SELECT count(*) FROM game_sessions WHERE player_id=$1 AND started_at>now()-interval '1 hour'`, id).Scan(&count) != nil {
		fail(w, 503, "Cannot start round")
		return
	}
	if count >= 120 {
		fail(w, 429, "Too many rounds; try practice mode")
		return
	}
	var recent bool
	if tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM game_sessions WHERE player_id=$1 AND started_at>now()-interval '2 seconds')`, id).Scan(&recent) != nil {
		fail(w, 503, "Cannot start round")
		return
	}
	if recent {
		fail(w, 429, "Wait before starting another round")
		return
	}
	var b [8]byte
	if _, err = rand.Read(b[:]); err != nil {
		fail(w, 500, "Cannot start round")
		return
	}
	seed := int64(binary.LittleEndian.Uint64(b[:]))
	var gameID string
	if tx.QueryRow(r.Context(), `INSERT INTO game_sessions(player_id,spawn_seed) VALUES($1,$2) RETURNING id::text`, id, seed).Scan(&gameID) != nil {
		fail(w, 503, "Cannot start round")
		return
	}
	if tx.Commit(r.Context()) != nil {
		fail(w, 503, "Cannot start round")
		return
	}
	reply(w, 201, map[string]any{"id": gameID, "schedule": makeSchedule(seed)})
}
func (a app) finishGame(w http.ResponseWriter, r *http.Request) {
	id, err := a.playerID(r)
	if err != nil {
		fail(w, 401, "Player session required")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 512*1024)
	var in struct {
		ID      string  `json:"id"`
		EndedAt int     `json:"endedAt"`
		Events  []click `json:"events"`
	}
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil || d.Decode(new(any)) != io.EOF || len(in.ID) != 36 {
		fail(w, 400, "Invalid round submission")
		return
	}
	var seed int64
	var started time.Time
	var status string
	err = a.db.QueryRow(r.Context(), `SELECT spawn_seed,started_at,validation_status FROM game_sessions WHERE id::text=$1 AND player_id=$2`, in.ID, id).Scan(&seed, &started, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 404, "Round not found")
		return
	}
	if err != nil {
		fail(w, 503, "Cannot verify round")
		return
	}
	if status != "pending" {
		fail(w, 409, "Round already submitted")
		return
	}
	age := time.Since(started)
	g, replayErr := replay(makeSchedule(seed), in.Events, in.EndedAt)
	if replayErr != nil || age > 10*time.Minute || age+time.Second < time.Duration(in.EndedAt)*time.Millisecond {
		_, err = a.db.Exec(r.Context(), `UPDATE game_sessions SET validation_status='rejected',ended_at=now() WHERE id::text=$1 AND player_id=$2 AND validation_status='pending'`, in.ID, id)
		if err != nil {
			fail(w, 503, "Cannot verify round")
			return
		}
		fail(w, 422, "Round failed validation")
		return
	}
	tag, err := a.db.Exec(r.Context(), `UPDATE game_sessions SET validation_status='verified',score=$3,highest_combo=$4,fairies_caught=$5,ended_at=now() WHERE id::text=$1 AND player_id=$2 AND validation_status='pending'`, in.ID, id, g.score, g.highest, g.caught)
	if err != nil {
		fail(w, 503, "Cannot save round")
		return
	}
	if tag.RowsAffected() != 1 {
		fail(w, 409, "Round already submitted")
		return
	}
	reply(w, 200, map[string]any{"score": g.score, "status": "verified"})
}
