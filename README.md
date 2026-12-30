> **НЕ СКАЧИВАЙТЕ CORE-ФАЙЛЫ, ВСЁ ЧТО НУЖНО СКАЧАТЬ НАХОДИТСЯ В РЕЛИЗАХ.**

<img width="1080" height="540" alt="banner" src="https://github.com/user-attachments/assets/fc0614e8-5743-41d0-98c8-1f021839c1ce" />

# MonoContrast ISL (MCI)

> **Дисклеймер:** Для работы темы и плагинов **обязателен BetterDiscord** — без него ничего работать не будет. Тема может быть несовместима с рядом сторонних плагинов, а также с другими темами по очевидным причинам.
> Всё содержимое - результат "Вайб-кодинга" и дурной головы автора.

**MonoContrast ISL** — модульная тема для **BetterDiscord** (`@author Ⅱ`) с раздельными «островами» интерфейса и подключаемыми эффектами.

## Из чего состоит проект

- **MCI — `MonoContrast ISL`** (`MonoContrastISL.theme.css`) — сама тема для BetterDiscord. Подключает ядро и нужные эффекты, подстраивается под темы Discord и Nitro. Можно настроить под свой вкус и стиль.
- **MCS — `MonoContrastSettings`** (`MonoContrastSettings.plugin.js`) — плагин-настройщик для MCI. Позволяет удобно менять цвета, отступы, пресеты и включать/выключать эффекты прямо в интерфейсе Discord, не правя CSS вручную.
- **MCV — `MonoContrastVisualizer`** (`MonoContrastVisualizer-loader.plugin.js` + `visualizer-core.js`) — совместимый плагин аудио-визуализатора. Реагирует на звук, подхватывает цвета и анимации MCI/MCS и поддерживает разные формы, режимы симметрии и свою эмблему в центре (Водяной знак `Ⅱ`, текст или картинка).

## Установка

1. Положите `MonoContrastISL.theme.css` (**MCI**) в папку тем BetterDiscord и включите тему.
2. При желании добавьте `MonoContrastSettings.plugin.js` (**MCS**) в папку плагинов BetterDiscord и включите.
3. При желании добавьте `MonoContrastVisualizer-loader.plugin.js` (**MCV**) в папку плагинов BetterDiscord и включите.
