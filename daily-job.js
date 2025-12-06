// daily-job.js
require('dotenv').config();
const twilio = require('twilio');
const db = require('./db');

const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const fromNumber = process.env.TWILIO_WHATSAPP_NUMBER; // e.g. "whatsapp:+14155238886"

const client = twilio(accountSid, authToken);

async function getTodayChallenge() {
  const res = await db.query(
    `SELECT id, question_text
     FROM challenges
     WHERE scheduled_for = CURRENT_DATE`
  );

  if (res.rows.length === 0) return null;
  return res.rows[0];
}

async function getActiveUsers() {
  const res = await db.query(
    'SELECT phone_number FROM users WHERE is_active = TRUE'
  );
  return res.rows;
}

async function sendChallenges() {
  const challenge = await getTodayChallenge();
  if (!challenge) {
    console.log('No challenge found for today.');
    return;
  }

  const users = await getActiveUsers();
  if (users.length === 0) {
    console.log('No active users to send the challenge to.');
    return;
  }

  console.log(`Sending challenge "${challenge.question_text}" to ${users.length} users`);

  for (const user of users) {
    const to = `whatsapp:${user.phone_number}`;
    try {
      const message = await client.messages.create({
        from: fromNumber,
        to,
        body: challenge.question_text
      });
      console.log(`Sent to ${to}. SID: ${message.sid}`);
    } catch (err) {
      console.error(`Failed to send to ${to}:`, err.message);
    }
  }
}

sendChallenges()
  .then(() => {
    console.log('Done sending daily challenges.');
    process.exit(0);
  })
  .catch(err => {
    console.error('Unexpected error in daily-job:', err);
    process.exit(1);
  });
