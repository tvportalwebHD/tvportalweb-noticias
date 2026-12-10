yaml
name: Atualizar notícias

on:
  schedule:
    - cron: "7 * * * *"
  workflow_dispatch:

permissions:
  contents: write

jobs:
  atualizar:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Buscar manchetes
        run: node scripts/atualizar-noticias.mjs
      - name: Salvar se mudou
        run: |
          git config user.name "tvportalweb-bot"
          git config user.email "bot@users.noreply.github.com"
          git add noticias.json
          git diff --cached --quiet || (git commit -m "Notícias $(date -u '+%Y-%m-%d %H:%M') UTC" && git push)
        
