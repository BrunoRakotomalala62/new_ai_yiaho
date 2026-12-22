# API GPT-6 Luna (yiaho.com)

```bash
npm install
npm start          # http://localhost:3000
```

| Usage | Requête |
|---|---|
| Texte | `GET /api?chat=bonjour&uid=123` |
| Image | `GET /api?chat=décrivez bien cette photo&image_url=URL_IMAGE_ICI&uid=123` |
| Reset | `GET /api?reset=1&uid=123` |

Réponse : `{ "status": true, "uid": "123", "model": "GPT-6 Luna (yiaho.com)", "response": "..." }`

- Mémoire par `uid` (20 derniers messages, expire après 60 min). Variables : PORT, MAX_HISTORY, SESSION_TTL_MIN.
- Images : png/jpg/gif/webp, 10 Mo max. Elles sont envoyées sur le serveur de yiaho (URL publique).
- Encodez les paramètres (espaces -> %20, et surtout image_url).
- Dépend du fonctionnement interne de yiaho.com : peut cesser de marcher s'ils changent leur site.
