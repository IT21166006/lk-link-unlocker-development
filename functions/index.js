"use strict";
const crypto = require("crypto");
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {initializeApp} = require("firebase-admin/app");
const {getFirestore, FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getAuth} = require("firebase-admin/auth");

initializeApp();
const db = getFirestore();
const REGION = "us-central1"; // keep in sync with FUNCTIONS_REGION in index.html

const EVENTS = new Set(["view", "click", "linkComplete", "complete"]);
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT_VISITOR = 60; // events per visitor+page per 10 min
const LIMIT_NET = 400; // events per hashed network per 10 min
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const requireAdmin = (req) => {
  if (!req.auth || req.auth.token.admin !== true) {
    throw new HttpsError("permission-denied", "Administrators only.");
  }
};

/**
 * Public, anonymous analytics endpoint. All counters are updated inside a
 * Firestore transaction so they stay consistent under concurrency.
 * Raw IP addresses are never stored: a salted, daily-rotating hash is used
 * only for short-lived rate limiting.
 */
exports.trackEvent = onCall({region: REGION, maxInstances: 20}, async (request) => {
  const d = request.data || {};
  const {campaignId, eventType, visitorId} = d;
  const linkId = d.linkId == null ? null : String(d.linkId);

  if (typeof campaignId !== "string" || !/^[a-z0-9-]{3,60}$/.test(campaignId)) {
    throw new HttpsError("invalid-argument", "Bad campaign.");
  }
  if (!EVENTS.has(eventType)) throw new HttpsError("invalid-argument", "Bad event.");
  if (typeof visitorId !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(visitorId)) {
    throw new HttpsError("invalid-argument", "Bad visitor id.");
  }

  const campSnap = await db.doc(`campaigns/${campaignId}`).get();
  if (!campSnap.exists || campSnap.get("status") !== "published") {
    throw new HttpsError("not-found", "Page not found.");
  }
  if (eventType === "click" || eventType === "linkComplete") {
    const ok = (campSnap.get("links") || []).some((l) => l.id === linkId && l.enabled !== false);
    if (!ok) throw new HttpsError("invalid-argument", "Unknown link.");
  }

  const now = Date.now();
  const date = new Date(now).toISOString().slice(0, 10);
  const ip = (request.rawRequest && request.rawRequest.ip) || "";
  const salt = process.env.RATE_SALT || "lk-link-unlocker";
  const vKey = "v_" + sha(`${visitorId}|${campaignId}`).slice(0, 32);
  const nKey = "n_" + sha(`${ip}|${date}|${salt}`).slice(0, 32);

  const statsRef = db.doc(`campaignStats/${campaignId}`);
  const dayRef = db.doc(`analytics/${campaignId}_${date}`);
  const visRef = db.doc(`campaigns/${campaignId}/visitors/${visitorId}`);
  const dayVisRef = db.doc(`analytics/${campaignId}_${date}/dailyVisitors/${visitorId}`);
  const rateRefs = [[db.doc(`rateLimits/${vKey}`), LIMIT_VISITOR], [db.doc(`rateLimits/${nKey}`), LIMIT_NET]];

  const inc = FieldValue.increment(1);
  const build = (unique) => {
    const o = {};
    if (eventType === "view") {
      o.views = inc;
      if (unique) o.uniqueVisitors = inc;
    }
    if (eventType === "click") {
      o.outboundClicks = inc;
      o.linkClicks = {[linkId]: inc};
    }
    if (eventType === "linkComplete") o.linkCompletes = {[linkId]: inc};
    if (eventType === "complete") o.completedSessions = inc;
    return o;
  };

  await db.runTransaction(async (tx) => {
    // ---- all reads first ----
    const rates = await Promise.all(rateRefs.map(([r]) => tx.get(r)));
    let isNewVisitor = false;
    let isNewDaily = false;
    if (eventType === "view") {
      const [v, dv] = await Promise.all([tx.get(visRef), tx.get(dayVisRef)]);
      isNewVisitor = !v.exists;
      isNewDaily = !dv.exists;
    }
    // ---- rate limiting ----
    rateRefs.forEach(([ref, limit], i) => {
      const cur = rates[i].exists ? rates[i].data() : null;
      const fresh = !cur || now - cur.start > WINDOW_MS;
      const count = fresh ? 1 : cur.count + 1;
      if (!fresh && cur.count >= limit) throw new HttpsError("resource-exhausted", "Too many requests.");
      tx.set(ref, {start: fresh ? now : cur.start, count, expireAt: Timestamp.fromMillis(now + 2 * WINDOW_MS)});
    });
    // ---- counters ----
    tx.set(statsRef, {...build(isNewVisitor), updatedAt: FieldValue.serverTimestamp()}, {merge: true});
    const dayDoc = build(isNewDaily);
    if (dayDoc.uniqueVisitors) dayDoc.uniqueVisitors = inc;
    tx.set(dayRef, {campaignId, date, ...dayDoc}, {merge: true});
    if (isNewVisitor) tx.set(visRef, {firstSeen: FieldValue.serverTimestamp()});
    if (isNewDaily) tx.set(dayVisRef, {expireAt: Timestamp.fromMillis(now + 3 * 864e5)});
  });

  if (eventType !== "view") {
    await db.collection("visitorEvents").add({
      campaignId, eventType, linkId, anonymousVisitorId: visitorId,
      timestamp: FieldValue.serverTimestamp(),
      expireAt: Timestamp.fromMillis(now + 90 * 864e5), // enable a Firestore TTL policy on this field
    });
  }
  return {ok: true};
});

/** Admin-only: grant the `admin` custom claim to an existing Auth user. */
exports.grantAdminRole = onCall({region: REGION}, async (request) => {
  requireAdmin(request);
  const email = String((request.data || {}).email || "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpsError("invalid-argument", "Invalid email.");
  let user;
  try {
    user = await getAuth().getUserByEmail(email);
  } catch (e) {
    throw new HttpsError("not-found", "No Firebase Authentication user with that email. Create the user first.");
  }
  await getAuth().setCustomUserClaims(user.uid, {admin: true});
  await db.doc(`users/${user.uid}`).set({email, role: "admin", createdAt: FieldValue.serverTimestamp()}, {merge: true});
  return {ok: true};
});

/** Admin-only: delete a page together with its stats, daily analytics and visitor records. */
exports.deleteCampaign = onCall({region: REGION}, async (request) => {
  requireAdmin(request);
  const id = String((request.data || {}).campaignId || "");
  if (!/^[a-z0-9-]{3,60}$/.test(id)) throw new HttpsError("invalid-argument", "Bad campaign id.");
  await db.recursiveDelete(db.doc(`campaigns/${id}`));
  await db.doc(`campaignStats/${id}`).delete();
  const days = await db.collection("analytics").where("campaignId", "==", id).get();
  for (const d of days.docs) await db.recursiveDelete(d.ref);
  return {ok: true};
});
