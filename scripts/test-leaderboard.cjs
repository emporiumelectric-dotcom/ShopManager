"use strict";

// Tests for the pure helpers behind the Staff Leaderboard tab (index.html):
// computePeriodRange, aggregateLeaderboard, staffInitials, timeAgo.
// Sliced and run in a vm sandbox, same style as test-record-transaction.cjs.
// These are pure functions (no ST, no DOM) so the sandbox only needs to
// supply the one global they read: TODAYKEY.

const assert = require("assert");
const vm = require("vm");
const fs = require("fs");
const path = require("path");

const html = fs
  .readFileSync(path.join(__dirname, "..", "index.html"), "utf8")
  .replace(/\r\n/g, "\n");

function sliceBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert(start >= 0 && end > start, "missing source markers: " + JSON.stringify(startMarker) + " .. " + JSON.stringify(endMarker));
  return html.slice(start, end);
}

const source = sliceBetween(
  "// ===== STAFF LEADERBOARD =====",
  "// computeLeaderboardEnd"
);

const h = require("./vm-harness.cjs");
const suite = h.makeSuite("leaderboard");
const test = suite.test;

function makeContext(todayKey) {
  const context = vm.createContext({ TODAYKEY: todayKey });
  vm.runInContext(source, context, { filename: "leaderboard.js" });
  return context;
}

function call(context, expr) {
  return vm.runInContext(expr, context);
}

// --- computePeriodRange ---------------------------------------------------

test("computePeriodRange('today') is just TODAYKEY on both ends", function () {
  const context = makeContext("2026-09-08");
  const r = call(context, "computePeriodRange('today', '', '')");
  assert.deepStrictEqual(h.plain(r), { from: "2026-09-08", to: "2026-09-08" });
});

test("computePeriodRange('week') starts on the most recent Monday (UTC)", function () {
  // 2026-09-08 is a Tuesday (UTC) -> most recent Monday is 2026-09-07.
  const context = makeContext("2026-09-08");
  const r = call(context, "computePeriodRange('week', '', '')");
  assert.deepStrictEqual(h.plain(r), { from: "2026-09-07", to: "2026-09-08" });
});

test("computePeriodRange('week') on a Monday returns that same Monday", function () {
  // 2026-09-07 is itself a Monday (UTC).
  const context = makeContext("2026-09-07");
  const r = call(context, "computePeriodRange('week', '', '')");
  assert.deepStrictEqual(h.plain(r), { from: "2026-09-07", to: "2026-09-07" });
});

test("computePeriodRange('month') starts on the 1st of the current UTC month", function () {
  const context = makeContext("2026-09-08");
  const r = call(context, "computePeriodRange('month', '', '')");
  assert.deepStrictEqual(h.plain(r), { from: "2026-09-01", to: "2026-09-08" });
});

test("computePeriodRange('custom') passes the given dates through, defaulting to TODAYKEY", function () {
  const context = makeContext("2026-09-08");
  const withDates = call(context, "computePeriodRange('custom', '2026-08-01', '2026-08-15')");
  assert.deepStrictEqual(h.plain(withDates), { from: "2026-08-01", to: "2026-08-15" });
  const noDates = call(context, "computePeriodRange('custom', '', '')");
  assert.deepStrictEqual(h.plain(noDates), { from: "2026-09-08", to: "2026-09-08" });
});

test("computePeriodRange('custom') with From after To swaps them instead of returning an empty range", function () {
  const context = makeContext("2026-09-08");
  const r = call(context, "computePeriodRange('custom', '2026-08-15', '2026-08-01')");
  assert.deepStrictEqual(h.plain(r), { from: "2026-08-01", to: "2026-08-15" });
});

// --- aggregateLeaderboard -----------------------------------------------------

function row(id, by, type, at, lines) {
  return {
    id: id, by_user: by, type: type, txn_date: at.slice(0, 10), created_at: at,
    store_id: "s1", ref: "", supplier: "",
    transaction_items: Array.from({ length: lines }, function () { return { qty: 1 }; })
  };
}

test("aggregateLeaderboard counts entries per type and item lines, ranked by entries", function () {
  const context = makeContext("2026-12-05");
  context.rows = [
    row("a1", "Akshay", "out", "2026-12-04T10:00:00Z", 2),
    row("a2", "Akshay", "in", "2026-12-04T11:00:00Z", 5),
    row("l1", "Lokesh", "out", "2026-12-04T09:00:00Z", 1),
    row("l2", "Lokesh", "out", "2026-12-04T12:00:00Z", 1),
    row("l3", "Lokesh", "transfer", "2026-12-05T08:00:00Z", 3)
  ];
  const r = h.plain(call(context, "aggregateLeaderboard(rows)"));
  assert.deepStrictEqual(r.map(function (p) { return [p.rank, p.name, p.total, p.out, p.in, p.transfer, p.lines]; }), [
    [1, "Lokesh", 3, 2, 0, 1, 5],
    [2, "Akshay", 2, 1, 1, 0, 7]
  ]);
  assert.strictEqual(r[0].last, "2026-12-05T08:00:00Z");
  assert.deepStrictEqual(r[0].entries.map(function (e) { return e.id; }), ["l3", "l2", "l1"], "newest entry first");
});

test("aggregateLeaderboard: equal entries are split by item lines, then by name", function () {
  const context = makeContext("2026-12-05");
  context.rows = [
    row("1", "Zed", "out", "2026-12-04T10:00:00Z", 1),
    row("2", "Amy", "out", "2026-12-04T10:00:00Z", 1),
    row("3", "Bob", "out", "2026-12-04T10:00:00Z", 4)
  ];
  const r = h.plain(call(context, "aggregateLeaderboard(rows)"));
  assert.deepStrictEqual(r.map(function (p) { return p.name; }), ["Bob", "Amy", "Zed"]);
});

test("aggregateLeaderboard: exact ties share a rank and the next rank skips (1, 2, 2, 4)", function () {
  const context = makeContext("2026-12-05");
  context.rows = [
    row("1", "A", "out", "2026-12-04T10:00:00Z", 1), row("2", "A", "out", "2026-12-04T10:00:00Z", 1),
    row("3", "B", "out", "2026-12-04T10:00:00Z", 1),
    row("4", "C", "out", "2026-12-04T10:00:00Z", 1),
    row("5", "D", "out", "2026-12-04T10:00:00Z", 0)
  ];
  const r = h.plain(call(context, "aggregateLeaderboard(rows)"));
  assert.deepStrictEqual(r.map(function (p) { return p.rank; }), [1, 2, 2, 4]);
});

test("aggregateLeaderboard: blank or missing by_user groups under 'Unknown'; unknown type counts as transfer", function () {
  const context = makeContext("2026-12-05");
  context.rows = [
    { id: "x", by_user: "  ", type: "out", txn_date: "2026-12-04" },
    { id: "y", by_user: null, type: "weird", txn_date: "2026-12-04" }
  ];
  const r = h.plain(call(context, "aggregateLeaderboard(rows)"));
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].name, "Unknown");
  assert.strictEqual(r[0].total, 2);
  assert.strictEqual(r[0].transfer, 1);
  assert.strictEqual(r[0].lines, 0);
});

test("aggregateLeaderboard: no rows gives an empty board", function () {
  const context = makeContext("2026-12-05");
  assert.deepStrictEqual(h.plain(call(context, "aggregateLeaderboard([])")), []);
  assert.deepStrictEqual(h.plain(call(context, "aggregateLeaderboard(null)")), []);
});

// --- staffInitials / timeAgo --------------------------------------------------

test("staffInitials uses first and last name", function () {
  const context = makeContext("2026-12-05");
  assert.strictEqual(call(context, "staffInitials('Akshay Harde')"), "AH");
  assert.strictEqual(call(context, "staffInitials('lokesh  kumar sharnagat')"), "LS");
  assert.strictEqual(call(context, "staffInitials('Owner')"), "O");
  assert.strictEqual(call(context, "staffInitials('')"), "?");
});

test("timeAgo reads naturally across minutes, hours and days", function () {
  const context = makeContext("2026-12-05");
  const now = Date.parse("2026-12-05T12:00:00Z");
  context.now = now;
  assert.strictEqual(call(context, "timeAgo('2026-12-05T11:59:40Z', now)"), "just now");
  assert.strictEqual(call(context, "timeAgo('2026-12-05T11:50:00Z', now)"), "10 min ago");
  assert.strictEqual(call(context, "timeAgo('2026-12-05T09:00:00Z', now)"), "3 hr ago");
  assert.strictEqual(call(context, "timeAgo('2026-12-04T12:00:00Z', now)"), "1 day ago");
  assert.strictEqual(call(context, "timeAgo('not a date', now)"), "");
});

suite.run();
