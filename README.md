# Spicetify wave visualizer+

A high-performance, ultra-smooth physics-based audio visualizer for Spicetify. Featuring real-time physics customization, dual-color gradients, and a reactive Neon bloom effect.

---

## Features

- **Spring Physics:** Inertia-based bar movement with adjustable friction, tension, sensitivity, and bar count (20–150) across four directions (`bottom-top`, `top-bottom`, `left-right`, and `right-left`), plus tip corner rounding and optional bar outlines.
- **Neon Glow:** Single-pass `Path2D` neon bloom (1–300) that scales with audio volume and derives its glow color from the active palette without per-bar shadow blur lag.
- **Dynamic & Manual Color Engine:** Extracts dark-to-bright contrasting gradients from album cover art (with color averaging, near-white distance sensitivity, and white-cover threshold tuning), falls back to Spicetify's color extractor or defaults, or lets you pick custom bottom, top, and outline colors manually.
- **CRT Scanlines:** Toggleable scanline overlay with adjustable scanline scale that reacts subtly to audio volume.
- **Hover Settings Panel & Persistence:** Hover-revealed settings menu styled with the active top-bar color and saved automatically to `localStorage` (`WaveVisualizerPlus_config`).
- **Audio Sync & Delay Compensation:** Tracks playback progress with drift smoothing, audio segment/beat interpolation, and a configurable `-300ms` to `+300ms` delay offset.
- **Background Toggle:** You can have either a transparent or opaque background, with your choice of color.
  
![Preview](preview.png)

---

## Installation

1.  Open your Spicetify config directory by running `spicetify config-dir` in your terminal.
2.  Navigate to the `CustomApps` folder.
3.  Create a new folder named `wave-visualizer`.
4.  Download the `.zip` file from the latest release, extract it, and copy its contents (`index.js`, `manifest.json`, etc.) into the newly created `wave-visualizer` folder.
5.  Add the app to your Spicetify configuration by running:
    ```bash
    spicetify config custom_apps wave-visualizer
    ```
6.  Apply the changes:
    ```bash
    spicetify apply
    ```

---

## Configuration

To access the settings panel:
1.  Open the **Wave+** tab in the Spotify sidebar.
2.  **Hover your mouse** over the top-right corner of the visualizer area.
3.  A transparent panel will appear allowing you to tweak many options.

---

## Updating

1.  Navigate to your Spicetify config directory: `spicetify config-dir`.
2.  Go to `CustomApps/wave-visualizer-plus`.
3.  Download the `.zip` file from the latest release, extract it, and replace the old files in your `wave-visualizer-plus` folder with the new ones.
4.  Run `spicetify apply`.

---

## Uninstallation

1.  Navigate to `CustomApps` and delete the `wave-visualizer-plus` folder.
2.  Remove the app from your Spicetify config:
    ```bash
    spicetify config custom_apps wave-visualizer-plus-
    ```
3.  Run `spicetify apply`.

---

## Troubleshooting

* **Bars are missing?** Ensure you are playing a song. If the screen is black, try running `spicetify restore backup apply`.
* **UI not appearing?** The settings panel is hidden to keep the look clean. Move your cursor to the **extreme top-right corner**.
* **Colors won't change?** Toggle "Manual Color" on and then off again to force a fresh extraction of the album art colors.
* **Poor performance?** Make sure to turn on Hardware Acceleration in your Spotify settings.
