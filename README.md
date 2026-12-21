# Редактор PDF

Браузерний редактор PDF для підписання й редагування документів. Головне завдання — швидко поставити відсканований підпис на листи, договори й доповідні записки. Усе обробляється в браузері користувача: документи нікуди не надсилаються.

| Середовище | Адреса | Звідки береться |
|---|---|---|
| **Прод** | https://targento.github.io/pdf-editor/ | останній реліз (тег `vX.Y.Z`) |
| **Staging** | https://targento.github.io/pdf-editor/staging/ | гілка `main` після кожного злиття |
| Артефакт Claude | https://claude.ai/artifact/VihWt6qq5kvdmd9c3AqgJG | дзеркало проду, оновлює Claude після релізу |

**[⬇ Завантажити програму для Windows](https://github.com/Targento/pdf-editor/releases/latest/download/pdf-editor-windows-x64-setup.exe)**: Windows 10/11, без прав адміністратора, працює без інтернету й оновлюється сама. Під час першого встановлення Windows може показати «Windows захистила ваш ПК»: «Докладніше» → «Однаково запустити». Інші файли (`.msi` для організацій, контрольні суми) — на сторінці [останнього релізу](https://github.com/Targento/pdf-editor/releases/latest).

## Можливості

- Підпис зі скану з автоматичним прибиранням фону, бібліотека підписів, малювання підпису.
- Текст, зображення (з прибиранням фону), замазка, сторінки з інших PDF, нові сторінки.
- Розпізнавання тексту (Tesseract, українська й англійська), зміна тексту документа, пошук і заміна.
- Малювання: перо, маркер, лінії, стрілки, рамки, еліпси, гумка.
- Збереження: PDF, PDF без прихованого вмісту, PNG, JPG, Word (DOCX), TXT; друк.
- Захист PDF паролем або PIN-кодом (AES-256, PDF 2.0).
- Електронні книги EPUB, FB2, DjVu, MOBI, AZW, AZW3 (без DRM) відкриваються як PDF.
- Режим читання: закладки, гортання змахуванням, масштаб, розмір літер у книгах, цитати й примітки з вивантаженням; м'який режим для очей.
- Допомога (F1): інструкція, кнопки, клавіші, версія, перевірка оновлень.
- Перевірка орфографії (Hunspell): українська, англійська, російська, ще 19 мов і свої словники.
- Мова інтерфейсу: українська, англійська, російська.
- Шрифти: Times New Roman, Arial, Calibri та ще 30 з кирилицею.

Є веб-версія, програма для Windows (`desktop/`, працює без інтернету) і артефакт Claude. Що вміє кожна з них — у [docs/FEATURES.md](docs/FEATURES.md).

## Структура

```
index.html            вся програма (HTML + CSS + JS в одному файлі)
tessdata/*.js         словники Tesseract (ukr, eng) у base64
word/                 документи Word: перетворення .docx на PDF (convert.js) і вільні шрифти з шириною літер як у Microsoft
books/                електронні книги: book.js (EPUB, FB2, розкладка, DjVu → PDF), mobi.js і djvu.js/.wasm — сторонні копії (scripts/books-vendor.mjs)
i18n/en.js, ru.js     переклади інтерфейсу (ключі збирає scripts/i18n-keys.mjs)
desktop/              програма для Windows (Tauri)
version.json          поточна версія; з нього програма перевіряє оновлення
CHANGELOG.md          історія змін
scripts/build-site.mjs  збирає сайт для Pages (прод + staging)
tests/                статичні перевірки й e2e-тести Playwright
.github/workflows/    CI/CD
docs/                 процес релізу, журнал робіт
```

Збірки немає: `index.html` відкривається як є. Бібліотеки підтягуються з CDN (cdnjs, jsDelivr) із зафіксованими версіями.

## Запуск локально

```powershell
npm ci
npm start            # http://localhost:4173
```

## Тести

```powershell
npm run check        # статичні перевірки: синтаксис, версії, CDN, секрети
npx playwright install chromium firefox
npm test             # e2e у Chromium і Firefox
```

## Цикл розробки → тест → прод

1. Гілка `<агент або автор>/<тема>` від `main`, зміни, запис у `CHANGELOG.md` → `[Unreleased]`.
2. Pull request → **CI**: статичні перевірки + e2e у двох браузерах + CodeQL. Злиття лише з зеленим CI.
3. Злиття в `main` → **Deploy** автоматично оновлює **staging** і проганяє smoke-тест на живому сайті.
4. Реліз: підняти версію (`npm run bump -- 1.5.0`), злити, поставити тег `v1.5.0` → **Release** знову проганяє всі тести, створює GitHub Release з архівом і викладає **прод**, після чого smoke-тест проду.
5. Відкат: `Deploy` → *Run workflow* з полем `prod_ref` = попередній тег.

Докладно — [docs/RELEASING.md](docs/RELEASING.md). Правила для агентів і людей — [AGENTS.md](AGENTS.md).

## Ліцензія

Код проєкту — під ліцензією MIT: [англійський текст](LICENSE) (чинний) і [переклад українською](LICENSE.uk.md). Його можна вільно використовувати, змінювати й поширювати, зберігаючи рядок про авторство (© 2026 Targento). Програма постачається «як є», без гарантій.

The project code is licensed under the [MIT License](LICENSE) (Ukrainian translation: [LICENSE.uk.md](LICENSE.uk.md)). You may freely use, modify and distribute it, keeping the copyright notice (© 2026 Targento). The software is provided "as is", without warranty.

Сторонні бібліотеки — за їхніми ліцензіями: pdf.js (Apache-2.0), pdf-lib (MIT), Tesseract.js (Apache-2.0), JSZip (MIT/GPLv3), шрифти Inter (OFL).
