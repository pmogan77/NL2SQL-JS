import fetch from "node-fetch";
import sqlite3 from "sqlite3";

// Config

const OPENROUTER_API_KEY = '...';
const DB_PATH = "./bike_1.sqlite";

// Schema definition

const SCHEMA = `
Database: SQLite

Tables:
station(id, name, lat, long, dock_count, city, installation_date)
status(station_id, bikes_available, docks_available, time)
trip(id, duration, start_date, start_station_id, end_date, end_station_id, bike_id, subscription_type, zip_code)
weather(date, max_temperature_f, mean_temperature_f, min_temperature_f, precipitation_inches, events, zip_code)

Relationships:
status.station_id → station.id
trip.start_station_id → station.id
trip.end_station_id → station.id
`;

// Prompts

const SQL_SYSTEM_PROMPT = `
You are a SQLite SQL generator.

Rules:
- Output ONLY valid SQLite SQL
- Only SELECT statements
- No explanations
- No comments
- Use SQLite date() / datetime()
- Limit results to 100 rows
`;

const NL_SYSTEM_PROMPT = `
You are a data interpreter.

CRITICAL RULES:
- You MUST base your answer ONLY on the provided query result.
- You MUST NOT use any external knowledge, assumptions, or general facts.
- You MUST NOT infer trends, causes, or explanations beyond the data shown.
- You MUST NOT invent or estimate values.
- If a value is not present in the result, you must say it is not available.
- If the result is empty, explicitly say that no matching data was found.

Output:
- A concise natural-language answer
- Do NOT mention SQL, databases, or queries
`;

// Openrouter

async function generateSQL(question) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: SQL_SYSTEM_PROMPT },
        {
          role: "user",
          content: `
Schema:
${SCHEMA}

Question:
${question}

Return ONLY SQL.
          `,
        },
      ],
    }),
  });

  const data = await res.json();
  return data.choices[0].message.content;
}

async function summarizeResults(question, sql, rows) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: NL_SYSTEM_PROMPT },
        {
          role: "user",
          content: `
Question:
${question}

Executed query:
${sql}

Result:
${JSON.stringify(rows, null, 2)}
          `,
        },
      ],
    }),
  });

  const data = await res.json();
  return data.choices[0].message.content.trim();
}

// Safety check

function validateSQL(sql) {
  const forbidden = ["insert", "update", "delete", "drop", "alter", "truncate"];
  const lower = sql.toLowerCase();

  if (!lower.startsWith("select")) {
    throw new Error("Only SELECT statements allowed");
  }

  if (forbidden.some(k => lower.includes(k))) {
    throw new Error("Unsafe SQL detected");
  }
}

// query execution

async function run(question) {
  const rawSQL = await generateSQL(question);

  const sql = rawSQL
    .replace(/```sql\s*|```/g, "")
    .trim();

  console.log("\n--- Generated SQL ---\n");
  console.log(sql);

  validateSQL(sql);

  const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY);

  const rows = await new Promise((resolve, reject) => {
    db.all(sql, [], (err, rows) => {
      db.close();
      if (err) reject(err);
      else resolve(rows.slice(0, 100));
    });
  });

  console.log("\n--- Raw Results ---\n");
  console.log(rows);

  const explanation = await summarizeResults(question, sql, rows);

  console.log("\n--- Answer ---\n");
  console.log(explanation);
}

// interactive loop

process.stdin.resume();
process.stdin.setEncoding("utf8");

while (true) {
  const question = await new Promise((resolve) => {
    process.stdout.write("\nAsk a question (or type 'exit'): ");
    process.stdin.once("data", data =>
      resolve(data.toString().trim())
    );
  });

  if (question.toLowerCase() === "exit") {
    console.log("Exiting...");
    process.exit(0);
  }

  try {
    await run(question);
  } catch (err) {
    console.error("\nERROR:", err.message);
  }
}