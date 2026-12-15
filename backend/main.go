package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
)

type app struct{ db *pgxpool.Pool }
type player struct {
	ID       string `json:"id"`
	Nickname string `json:"nickname"`
}
type rank struct {
	Nickname string `json:"nickname"`
	Score    int    `json:"score"`
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, msg string) {
	reply(w, status, map[string]string{"error": msg})
}
func hash(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }
func token() (string, error) {
	b := make([]byte, 32)
	_, err := rand.Read(b)
	return hex.EncodeToString(b), err
}
func validName(s string) bool {
	n := utf8.RuneCountInString(s)
	if n < 3 || n > 20 {
		return false
	}
	for _, c := range s {
		if !unicode.IsLetter(c) && !unicode.IsDigit(c) && c != ' ' && c != '_' && c != '-' {
			return false
		}
	}
	return true
}
func (a app) register(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	var in struct {
		Nickname string `json:"nickname"`
	}
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil {
		fail(w, 400, "Invalid request")
		return
	}
	in.Nickname = strings.TrimSpace(in.Nickname)
	if !validName(in.Nickname) {
		fail(w, 400, "Use 3–20 letters, numbers, spaces, hyphens or underscores")
		return
	}
	t, err := token()
	if err != nil {
		fail(w, 500, "Could not create player")
		return
	}
	var p player
	err = a.db.QueryRow(r.Context(), `INSERT INTO players (nickname,session_token_hash) VALUES ($1,$2) RETURNING id::text,nickname`, in.Nickname, hash(t)).Scan(&p.ID, &p.Nickname)
	if err != nil {
		fail(w, 500, "Could not create player")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "fairy_session", Value: t, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: r.TLS != nil || os.Getenv("COOKIE_SECURE") == "true", MaxAge: 31536000})
	reply(w, 201, map[string]string{"id": p.ID, "nickname": p.Nickname, "token": t})
}

// Accept bearer sessions for the hosted frontend and existing cookies for local play.
func sessionToken(r *http.Request) (string, error) {
	var value string
	if auth := r.Header.Get("Authorization"); auth != "" {
		parts := strings.Fields(auth)
		if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
			return "", errors.New("invalid authorization")
		}
		value = parts[1]
	} else {
		c, err := r.Cookie("fairy_session")
		if err != nil {
			return "", errors.New("no session")
		}
		value = c.Value
	}
	if len(value) != 64 {
		return "", errors.New("invalid session")
	}
	if _, err := hex.DecodeString(value); err != nil {
		return "", errors.New("invalid session")
	}
	return value, nil
}

func (a app) me(w http.ResponseWriter, r *http.Request) {
	t, err := sessionToken(r)
	if err != nil {
		fail(w, 401, "No player session")
		return
	}
	var p player
	err = a.db.QueryRow(r.Context(), `SELECT id::text,nickname FROM players WHERE session_token_hash=$1`, hash(t)).Scan(&p.ID, &p.Nickname)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 401, "No player session")
		return
	}
	if err != nil {
		fail(w, 500, "Could not load player")
		return
	}
	reply(w, 200, p)
}
func (a app) leaderboard(w http.ResponseWriter, r *http.Request) {
	period := r.URL.Query().Get("period")
	if period == "" {
		period = "all"
	}
	if period != "all" && period != "weekly" {
		fail(w, 400, "Invalid period")
		return
	}
	rows, err := a.db.Query(r.Context(), `SELECT p.nickname,MAX(g.score) AS best FROM game_sessions g JOIN players p ON p.id=g.player_id WHERE g.validation_status='verified' AND g.ended_at IS NOT NULL AND ($1='all' OR g.ended_at >= (date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) GROUP BY p.id,p.nickname ORDER BY best DESC,p.id LIMIT 100`, period)
	if err != nil {
		fail(w, 500, "Could not load leaderboard")
		return
	}
	defer rows.Close()
	out := []rank{}
	for rows.Next() {
		var v rank
		if rows.Scan(&v.Nickname, &v.Score) != nil {
			fail(w, 500, "Could not load leaderboard")
			return
		}
		out = append(out, v)
	}
	if rows.Err() != nil {
		fail(w, 500, "Could not load leaderboard")
		return
	}
	reply(w, 200, out)
}
func main() {
	_ = godotenv.Load()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		log.Fatal("DATABASE_URL is missing")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		cancel()
		log.Fatal("Database configuration failed")
	}
	defer db.Close()
	err = db.Ping(ctx)
	cancel()
	if err != nil {
		log.Fatal("Database connection failed")
	}
	log.Println("PostgreSQL connected successfully")
	a := app{db}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		if db.Ping(r.Context()) != nil {
			fail(w, 503, "Database disconnected")
			return
		}
		reply(w, 200, map[string]string{"status": "online", "database": "connected", "service": "Fairy Dot 2.0 API"})
	})
	mux.HandleFunc("POST /players", a.register)
	mux.HandleFunc("GET /players/me", a.me)
	mux.HandleFunc("GET /leaderboard", a.leaderboard)
	mux.HandleFunc("POST /games/start", a.startGame)
	mux.HandleFunc("POST /games/finish", a.finishGame)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "http://localhost:5173" ||
			origin == "http://127.0.0.1:5173" ||
			origin == "https://danielleloise.github.io" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Add("Vary", "Origin")
		} else if origin != "" {
			fail(w, 403, "Origin not permitted")
			return
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		mux.ServeHTTP(w, r.WithContext(ctx))
	})
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	server := &http.Server{Addr: "0.0.0.0:" + port, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second}
	log.Println("Fairy Dot API running on port " + port)
	log.Fatal(server.ListenAndServe())
}
