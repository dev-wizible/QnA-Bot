// server.js
require("dotenv").config();
const express = require("express");
const twilio = require("twilio");
const db = require("./db");
const OpenAI = require("openai");

const app = express();
const PORT = process.env.PORT || 3000;

// Parse application/x-www-form-urlencoded (Twilio webhook format)
app.use(express.urlencoded({ extended: false }));

// Verify environment variables on startup
console.log("=== Environment Check ===");
console.log("DATABASE_URL:", process.env.DATABASE_URL ? "✓ Set" : "✗ MISSING");
console.log(
  "TWILIO_ACCOUNT_SID:",
  process.env.TWILIO_ACCOUNT_SID ? "✓ Set" : "✗ MISSING"
);
console.log(
  "TWILIO_AUTH_TOKEN:",
  process.env.TWILIO_AUTH_TOKEN ? "✓ Set" : "✗ MISSING"
);
console.log(
  "OPENAI_API_KEY:",
  process.env.OPENAI_API_KEY ? "✓ Set" : "✗ MISSING"
);
console.log("========================");

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function getOrCreateUser(phoneNumber) {
  const existing = await db.query(
    "SELECT id FROM users WHERE phone_number = $1",
    [phoneNumber]
  );

  if (existing.rows.length > 0) {
    return existing.rows[0].id;
  }

  const inserted = await db.query(
    "INSERT INTO users (phone_number) VALUES ($1) RETURNING id",
    [phoneNumber]
  );

  return inserted.rows[0].id;
}

async function getTodayChallenge() {
  const res = await db.query(
    `SELECT id, question_text, expert_answer, expert_reasoning
     FROM challenges
     WHERE scheduled_for = CURRENT_DATE`
  );

  if (res.rows.length === 0) return null;
  return res.rows[0];
}

async function generateFeedback(challenge, userAnswer) {
  const prompt = `
You are an expert coach. A student has answered a daily challenge.

The Challenge: ${challenge.question_text}
My Expert Answer (The Standard): ${challenge.expert_answer}
My Expert Reasoning (The Logic): ${challenge.expert_reasoning}

Student Answer: ${userAnswer}

Instructions:
Compare the Student Answer to the Expert Answer.
If the student is correct, briefly explain why based on the Expert Reasoning.
If the student is incorrect or vague, use the Expert Reasoning to correct them.
Tone: Constructive, direct, and encouraging.
Keep the reply under 150 words.
  `;

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: prompt.trim() }],
  });

  const message = completion.choices[0].message.content || "";
  return message.trim();
}

app.post("/whatsapp", async (req, res) => {
  const twiml = new twilio.twiml.MessagingResponse();

  console.log("=== Webhook Received ===");
  console.log("Full request body:", JSON.stringify(req.body, null, 2));

  try {
    const from = req.body.From; // "whatsapp:+91xxxx..."
    const body = (req.body.Body || "").trim();

    console.log("Parsed message:", { from, body });

    if (!from || !body) {
      console.log("Empty message received, sending error response");
      twiml.message("I got an empty message, please try again.");
      res.type("text/xml").send(twiml.toString());
      return;
    }

    const phoneNumber = from.replace("whatsapp:", "");
    console.log("Phone number extracted:", phoneNumber);

    console.log("Creating/fetching user...");
    const userId = await getOrCreateUser(phoneNumber);
    console.log("User ID:", userId);

    console.log("Fetching today's challenge...");
    const challenge = await getTodayChallenge();
    console.log("Challenge found:", challenge ? "Yes" : "No");

    if (!challenge) {
      twiml.message(
        "No challenge is configured for today yet. Please try again later."
      );
      res.type("text/xml").send(twiml.toString());
      return;
    }

    const feedback = await generateFeedback(challenge, body);

    await db.query(
      `INSERT INTO responses (
         user_id,
         challenge_id,
         user_answer_text,
         ai_generated_feedback
       ) VALUES ($1, $2, $3, $4)`,
      [userId, challenge.id, body, feedback]
    );

    twiml.message(feedback);
  } catch (err) {
    console.error("Error in /whatsapp handler:", err);
    twiml.message("Sorry, something went wrong on my side.");
  }

  res.type("text/xml").send(twiml.toString());
});

// Simple health check
app.get("/", (req, res) => {
  res.send("WhatsApp MVP server is running");
});

// Test database connection endpoint
app.get("/test-db", async (req, res) => {
  try {
    const result = await db.query("SELECT NOW() as time");
    const users = await db.query("SELECT COUNT(*) as count FROM users");
    const challenges = await db.query(
      "SELECT COUNT(*) as count FROM challenges"
    );

    res.json({
      status: "Database connected!",
      serverTime: result.rows[0].time,
      userCount: users.rows[0].count,
      challengeCount: challenges.rows[0].count,
    });
  } catch (err) {
    console.error("Database test failed:", err);
    res.status(500).json({ error: err.message });
  }
});

// Test user creation endpoint (for debugging)
app.get("/test-user/:phone", async (req, res) => {
  try {
    const phoneNumber = req.params.phone;
    const userId = await getOrCreateUser(phoneNumber);
    res.json({ success: true, userId, phoneNumber });
  } catch (err) {
    console.error("User creation test failed:", err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
