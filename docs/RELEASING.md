# Цикл розробки, тестування й релізу

```
 гілка ──PR──▶ CI (перевірки + e2e) ──злиття──▶ main ──▶ Deploy: CI ще раз → staging + smoke
                                                  │
                                    тег vX.Y.Z ───┴──▶ Release: CI на тегу → GitHub Release → Deploy prod → smoke
```

## Workflows

| Файл | Коли | Що робить |
|---|---|---|
| `ci.yml` | кожен PR і push; викликається з Deploy і Release | статичні перевірки (`npm run check`), запис у CHANGELOG для PR, e2e у Chromium, Firefox і мобільному профілі, перевірка зашифрованих PDF через `qpdf` |
| `deploy.yml` | push у `main`, виклик з Release, вручну | збирає сайт: корінь = прод (останній тег), `/staging/` = `main`; викладає в GitHub Pages; перевірка, що живі адреси віддають саме цю версію, і smoke-тести; оновлює кеш стрічки оновлень jsDelivr |
| `release.yml` | push тегу `vX.Y.Z` | тег має бути на `main` і збігатися з версією; повний CI; GitHub Release з архівом і нотатками з CHANGELOG; деплой проду |
| `audit.yml` | щотижня, PR, виклик з Release | нейромережі звіряються з перевіреними (OWASP AI); бібліотеки з CDN, їхні модулі й Rust-пакети програми для Windows звіряються з osv.dev; знайдена вразливість зупиняє реліз |
| `codeql.yml` | PR, push, щотижня | аналіз безпеки JavaScript (лише для публічного репозиторію) |
| `dependabot.yml` | щомісяця | оновлення Actions і тестових інструментів |

## Реліз

1. Переконатися, що в `CHANGELOG.md` → `[Unreleased]` описано всі зміни.
2. Гілка `release/X.Y.Z`: `npm run bump -- X.Y.Z` (оновить `index.html`, `version.json`, `CHANGELOG.md`, `package.json`), перевірка за OWASP AI з новим розділом у `docs/OWASP-AI.md` і `npm run audit:ai`, PR, зелений CI, злиття.
3. **З дозволу власника**: `git tag vX.Y.Z origin/main && git push origin vX.Y.Z`.
4. Дочекатися зеленого Release. Прод: https://targento.github.io/pdf-editor/ — у Допомозі має бути нова версія. Якщо smoke каже, що сайт віддає стару, запустити **Deploy** вручну з порожнім `prod_ref`.
5. Claude оновлює артефакт (дзеркало) файлом `index.html` з тегу. Для розпізнавання там мають лежати чотири файли з `OCR_SHA` у `vendor/tesseract.js…`: інші сервери артефакту недоступні.

Користувачі старої версії побачать червону крапку на «?» і повідомлення про оновлення (перевірка раз на добу через jsDelivr `@main/version.json`; Deploy оновлює цей кеш, щойно версія з `main` з'явилася в проді).

## Якщо знайдено вразливість

1. Оновити бібліотеку до виправленої версії — звичайним PR.
2. Якщо вразлива частина в редакторі не використовується — перевірити це за кодом і додати запис із поясненням у `scripts/libs-accepted.json`. Виняток діє лише для цієї версії; зайвий виняток перевірка попросить прибрати.

Локально: `npm run audit:libs` (без Rust-пакетів).

## Відкат

Actions → **Deploy** → *Run workflow* → `prod_ref` = попередній тег (наприклад `v1.3.0`). Staging не змінюється. Потім виправлення — звичайним PR і новим тегом.

## Одноразове налаштування репозиторію

- Settings → Pages → Source: **GitHub Actions**.
- Settings → Environments → `github-pages`: дозволити деплой з `main` і тегів `v*`.
- Settings → Branches (публічний репозиторій або план Pro): захист `main` — PR обов'язковий, обов'язкові перевірки `Static checks`, `E2E (chromium)`, `E2E (firefox)`, `E2E (mobile)`.
- Settings → Tags (rulesets): створювати теги `v*` може лише власник.
