# ⚽ Football TV

Проста веб-апка для перегляду футбольних матчів із групуванням по лігах і датах. Працює на GitHub Pages.

## 📁 Структура проєкту

- `index.html` — фронтенд, який відображає `matches.json` та `manual_matches.json`
- `match-status.js` — спільні хелпери статусів матчів (live / finished / час початку)
- `matches.json` — згенеровані дані матчів і таблиці УПЛ
- `matches.meta.json` — метадані кешу для генератора
- `manual_matches.json` — ручні події, які додаються через вбудовану адмінку
- `parse.js` — збирає дані з джерел і оновлює `matches.json`
- `package.json` — npm-скрипти для запуску й тестування
- `.github/workflows/update.yml` — GitHub Actions workflow для автооновлення

## 🚀 Як це працює

Розклад УПЛ береться насамперед із Flashscore.ua: парсер об’єднує фіди майбутніх матчів і результатів. Час початку з поля `AD` (Unix timestamp) переводиться в `Europe/Kyiv` з урахуванням літнього/зимового часу. Свіжий час замінює попередній у кеші; календар УПЛ та інші джерела використовуються лише коли Flashscore недоступний.

Перевірка парсера та UI: `npm test` (або окремо `node test_schedule_times.js`, `node test_current_scores.js`, `node test_live.js`, `node test_audit_fixes.js`).

### Локально

1. Згенеруй свіжі дані:

    ```bash
    node parse.js
    ```

2. Якщо треба примусово оновити дані, навіть коли кеш ще свіжий:

    ```bash
    node parse.js --force
    ```

3. Відкрий `index.html` у браузері або через Live Server у VS Code.

### GitHub Pages

- GitHub Pages показує вже згенерований `matches.json`
- Автооновлення виконує GitHub Actions за розкладом
- Після кожного успішного запуску workflow комітить оновлені `matches.json` і `matches.meta.json`

## 🔄 Автооновлення даних
Workflow запускається:

- за розкладом кожні 5 хвилин (GitHub Actions може запускатися із затримкою; для `schedule` поважається TTL-кеш)
- вручну через `workflow_dispatch` (примусове оновлення)

`parse.js` використовує TTL-кеш:

- стандартний TTL — 120 хвилин
- якщо є матчі на сьогодні або завтра — TTL зменшується до 10 хвилин
- якщо тривають live-матчі — TTL зменшується до 5 хвилин
- можна примусово обійти кеш через `--force`, `--refresh`, `--refresh-now` або `FORCE_REFRESH=1`

## 📝 Формат `matches.json`

```json
{
  "Назва ліги": [
    {
      "home": "Команда господарів",
      "away": "Команда гостей",
      "league": "Назва ліги",
      "time": "HH:MM",
      "date": "день, DD місяця",
      "dateIso": "YYYY-MM-DD",
      "status": "Match Finished" | "Scheduled" | "Live",
      "score": "X - Y" | ""
    }
  ]
}
```

## ✨ Можливості

- Підтримка кількох турнірів: УПЛ, Ліга чемпіонів, Кубок України, єврокубки
- Групування матчів по датах
- Показ рахунку або часу початку
- Актуальні дані без окремого backend-сервера
- Робота на GitHub Pages
- Автоматичне оновлення через GitHub Actions

## 🔧 Оновлення даних вручну

Якщо хочеш оновити дані прямо зараз, запусти:

```bash
node parse.js --force
```
