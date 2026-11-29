/**
 * Android app icon for dark mode: the adaptive icon's background and foreground get night versions
 * (values-night/colors.xml and mipmap-night-*), so launchers that follow the system theme show the dark icon.
 * Launchers that don't keep the light one; themed icons (Android 13+) use the monochrome image either way.
 *
 * Options: foregroundDir (ic_launcher_foreground-<density>.png, 108dp), backgroundColor (night background).
 */
const fs = require("fs");
const path = require("path");
const { AndroidConfig, withAndroidColorsNight, withDangerousMod } = require("expo/config-plugins");

const DENSITIES = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"];

module.exports = function withNightAppIcon(config, { foregroundDir, backgroundColor = "#000000" }) {
  config = withAndroidColorsNight(config, (cfg) => {
    cfg.modResults = AndroidConfig.Colors.assignColorValue(cfg.modResults, { name: "iconBackground", value: backgroundColor });
    return cfg;
  });
  return withDangerousMod(config, [
    "android",
    async (cfg) => {
      const res = path.join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "res");
      for (const density of DENSITIES) {
        const from = path.join(cfg.modRequest.projectRoot, foregroundDir, `ic_launcher_foreground-${density}.png`);
        const dir = path.join(res, `mipmap-night-${density}`);
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(from, path.join(dir, "ic_launcher_foreground.png"));
      }
      return cfg;
    },
  ]);
};
