/**
 * One-time bootstrap: make an existing Firebase Auth user an administrator.
 *
 *   cd functions && npm install
 *   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccountKey.json   (keep this file PRIVATE, never commit it)
 *   node scripts/grant-admin.js you@example.com
 */
const {initializeApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");

const email = process.argv[2];
if (!email) {
  console.error("Usage: node scripts/grant-admin.js <email>");
  process.exit(1);
}
initializeApp();
(async () => {
  const user = await getAuth().getUserByEmail(email);
  await getAuth().setCustomUserClaims(user.uid, {admin: true});
  await getFirestore().doc(`users/${user.uid}`).set({email, role: "admin", createdAt: FieldValue.serverTimestamp()}, {merge: true});
  console.log(`✔ ${email} (${user.uid}) is now an administrator. Sign out and in again.`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
