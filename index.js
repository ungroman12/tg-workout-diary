require('dotenv').config();
const fs = require('fs');
const path = require('path');
const TelegramBot = require('node-telegram-bot-api');

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('❌ BOT_TOKEN not found in .env');
  process.exit(1);
}

const bot = new TelegramBot(token, { polling: true });
bot.on('polling_error', (err) => console.log('polling_error:', err.message));

const WEBAPP_URL = 'https://ungroman12.github.io/tg-workout-webapp/';
const DATA_FILE = path.join(__dirname, 'workouts.json');

// ---------- helpers ----------
function ensureFile() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ version: 1, users: {} }, null, 2), 'utf8');
  }
}

function loadDB() {
  ensureFile();
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const db = JSON.parse(raw);
    if (!db.users) db.users = {};
    return db;
  } catch {
    return { version: 1, users: {} };
  }
}

function saveDB(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8');
}

function todayISO() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  const local = new Date(d.getTime() - off * 60 * 1000);
  return local.toISOString().slice(0, 10);
}

function safeText(x) {
  return (x == null) ? '' : String(x);
}

function calcVolume(workout) {
  let sum = 0;
  const exs = Array.isArray(workout.exercises) ? workout.exercises : [];
  for (const ex of exs) {
    const sets = Array.isArray(ex.sets) ? ex.sets : [];
    for (const s of sets) {
      const w = Number(s.w || 0);
      const r = Number(s.r || 0);
      sum += w * r;
    }
  }
  return Math.round(sum);
}

function formatWorkout(w) {
  const title = safeText(w.title || 'Тренировка');
  const date = safeText(w.date || '');
  const exCount = Array.isArray(w.exercises) ? w.exercises.length : 0;
  const vol = calcVolume(w);

  let lines = [];
  lines.push(`🏋️ ${title}`);
  if (date) lines.push(`📅 ${date}`);
  lines.push(`📌 Упражнений: ${exCount} • Объём: ${vol} кг`);

  const exs = Array.isArray(w.exercises) ? w.exercises : [];
  for (const ex of exs) {
    lines.push(`\n— ${safeText(ex.name || 'Упражнение')}`);
    const sets = Array.isArray(ex.sets) ? ex.sets : [];
    sets.forEach((s, i) => {
      lines.push(`  ${i + 1}) ${safeText(s.w)} кг × ${safeText(s.r)} повт`);
    });
  }
  return lines.join('\n');
}

// ---------- commands ----------
bot.onText(/^\/start$/, async (msg) => {
  const chatId = msg.chat.id;

  await bot.sendMessage(
    chatId,
    'Привет! Я дневник тренировок 💪\n\nОткрой приложение:',
    {
      reply_markup: {
        keyboard: [
          [
            {
              text: '📓 Открыть дневник тренировок',
             web_app: { url: "https://ungroman12.github.io/tg-workout-webapp/?v=20260207-1" },
            },
          ],
          [{ text: '📅 Сегодня (/today)' }, { text: '🧾 История (/history)' }],
          [{ text: '📦 Экспорт (/export)' }],
        ],
        resize_keyboard: true,
      },
    }
  );
});

bot.onText(/^\/today$/, (msg) => {
  const chatId = msg.chat.id;
  const userId = String(msg.from?.id || chatId);

  const db = loadDB();
  const list = db.users[userId] || [];
  const t = todayISO();

  const todays = list.filter(w => w.date === t).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));

  if (!todays.length) {
    bot.sendMessage(chatId, `Сегодня (${t}) тренировок нет. Открой Mini App и добавь тренировку.`);
    return;
  }

  const text = todays.map((w, i) => `\n#${i + 1}\n${formatWorkout(w)}`).join('\n');
  bot.sendMessage(chatId, `📅 Сегодня (${t}) найдено: ${todays.length}\n${text}`);
});

bot.onText(/^\/history$/, (msg) => {
  const chatId = msg.chat.id;
  const userId = String(msg.from?.id || chatId);

  const db = loadDB();
  const list = (db.users[userId] || []).slice().sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  const last = list.slice(0, 10);

  if (!last.length) {
    bot.sendMessage(chatId, 'История пуста. Открой Mini App и сохрани первую тренировку.');
    return;
  }

  const text = last.map((w, i) => {
    const title = safeText(w.title || 'Тренировка');
    const date = safeText(w.date || '');
    const vol = calcVolume(w);
    return `${i + 1}) ${date} — ${title} — ${vol} кг`;
  }).join('\n');

  bot.sendMessage(chatId, `🧾 Последние тренировки:\n${text}`);
});

bot.onText(/^\/export$/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = String(msg.from?.id || chatId);

  const db = loadDB();
  const list = db.users[userId] || [];

  const payload = {
    exportedAt: new Date().toISOString(),
    userId,
    workouts: list
  };

  const tmpPath = path.join(__dirname, `export_${userId}.json`);
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');

  await bot.sendDocument(chatId, tmpPath, {}, { filename: 'workouts_export.json', contentType: 'application/json' });

  // можно удалить временный файл
  try { fs.unlinkSync(tmpPath); } catch {}
});

// ---------- WebApp data handler ----------
bot.on('message', (msg) => {
  const chatId = msg.chat.id;

  // ВАЖНО: данные из Mini App приходят сюда
  if (msg.web_app_data?.data) {
    const userId = String(msg.from?.id || chatId);

    let payload;
    try {
      payload = JSON.parse(msg.web_app_data.data);
    } catch (e) {
      bot.sendMessage(chatId, '❌ Не смог прочитать данные из Mini App (JSON).');
      return;
    }

    // типы сообщений
    if (payload.type === 'save_workout' && payload.workout) {
      const workout = payload.workout;

      // минимальная нормализация
      const normalized = {
        id: safeText(workout.id) || (Date.now().toString()),
        date: safeText(workout.date) || todayISO(),
        title: safeText(workout.title || 'Тренировка'),
        exercises: Array.isArray(workout.exercises) ? workout.exercises : [],
        createdAt: Number(workout.createdAt || Date.now()),
        source: 'webapp',
      };

      const db = loadDB();
      if (!db.users[userId]) db.users[userId] = [];

      // upsert по id
      const idx = db.users[userId].findIndex(w => String(w.id) === String(normalized.id));
      if (idx >= 0) db.users[userId][idx] = normalized;
      else db.users[userId].push(normalized);

      saveDB(db);

      bot.sendMessage(chatId, `✅ Тренировка сохранена в workouts.json\n\n${formatWorkout(normalized)}`);
      return;
    }

    if (payload.type === 'request_export') {
      bot.sendMessage(chatId, 'Ок! Для экспорта введи команду: /export');
      return;
    }

    bot.sendMessage(chatId, 'ℹ️ Получил данные из Mini App, но не знаю тип сообщения.');
  }
});

console.log('🤖 Bot is running...');
