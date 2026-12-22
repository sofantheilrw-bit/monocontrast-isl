# MonoContrast ISL (MCI)

**MonoContrast ISL** — модульная тема для **BetterDiscord** (`@author Ⅱ`) с раздельными «островами» интерфейса и подключаемыми эффектами. Ядро (`core.css`) и эффекты (`effects/`) подгружаются напрямую с GitHub Pages, поэтому выключенные эффекты не нагружают Discord.

## Из чего состоит проект

* **MCI — `MonoContrast ISL`** (`MonoContrastISL.theme.css`) — сама тема для BetterDiscord. Подключает ядро и нужные эффекты, подстраивается под темы Discord и Nitro.
* **MCS — `MonoContrastSettings`** (`MonoContrastSettings.plugin.js`) — плагин-настройщик для MCI. Позволяет удобно менять цвета, отступы, пресеты и включать/выключать эффекты прямо в интерфейсе Discord, не правя CSS вручную.
* **MCV — `MonoContrastVisualizer`** (`MonoContrastVisualizer-loader.plugin.js` + `visualizer-core.js`) — совместимый плагин аудио-визуализатора. Реагирует на звук, подхватывает цвета и анимации MCI/MCS и поддерживает разные формы, режимы симметрии и свою эмблему в центре (знак `Ⅱ`, текст или круглая картинка).

## Установка

1. Положите `MonoContrastISL.theme.css` (**MCI**) в папку тем BetterDiscord и включите тему.
2. При желании добавьте `MonoContrastSettings.plugin.js` (**MCS**) в папку плагинов BetterDiscord и включите.
3. При желании добавьте `MonoContrastVisualizer-loader.plugin.js` (**MCV**) в папку плагинов BetterDiscord и включите — он сам подгрузит актуальный `visualizer-core.js` с GitHub Pages.
