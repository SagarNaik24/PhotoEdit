# Screenshot to Editable Text

Upload, drop or paste a screenshot. The text is extracted in your browser (OCR with Tesseract.js) and shown in an editable box. You can copy it or download it as a .txt file.

## Run locally

Open `index.html` in a browser. If OCR fails when opened as a file, run a local server:

    python3 -m http.server 8000

Then visit http://localhost:8000

## Publish on GitHub Pages

1. Create a new public repository on GitHub, for example `screenshot-text-editor`.
2. Upload `index.html`, `style.css`, `app.js` and `README.md` to the repository root.
3. Go to Settings > Pages. Under "Build and deployment", choose "Deploy from a branch", select `main` and `/ (root)`, then Save.
4. After a minute your site is live at `https://YOUR-USERNAME.github.io/screenshot-text-editor/`.
