require('dotenv').config();
const express = require('express');
const cors = require('cors');
const https = require('https');

const app = express();

const API_KEY = process.env.GOOGLE_API_KEY;
const PLACE_ID = process.env.PLACE_ID;
const PORT = process.env.PORT || 3000;
const CACHE_DURATION = (parseInt(process.env.CACHE_DURATION_MINUTES) || 30) * 60 * 1000;

// Cache en mémoire
const cache = { data: null, timestamp: null };

// CORS : autorise toutes les origines (nécessaire pour Bubble.io)
app.use(cors());
app.use(express.json());

// Vérification config au démarrage
if (!API_KEY || !PLACE_ID) {
  console.error('ERREUR : GOOGLE_API_KEY et PLACE_ID doivent être définis dans .env');
  process.exit(1);
}

function fetchFromGoogle() {
  return new Promise((resolve, reject) => {
    const url = `https://maps.googleapis.com/maps/api/place/details/json`
      + `?place_id=${PLACE_ID}`
      + `&fields=name,rating,user_ratings_total,reviews`
      + `&key=${API_KEY}`
      + `&language=fr`
      + `&reviews_sort=newest`;

    https.get(url, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          if (parsed.status !== 'OK') {
            return reject(new Error(`Google API status: ${parsed.status} — ${parsed.error_message || ''}`));
          }
          const r = parsed.result;
          resolve({
            name: r.name,
            rating: r.rating,
            user_ratings_total: r.user_ratings_total,
            reviews: (r.reviews || []).map(review => ({
              author_name: review.author_name,
              rating: review.rating,
              text: review.text,
              relative_time: review.relative_time_description,
              profile_photo_url: review.profile_photo_url,
              time: review.time
            }))
          });
        } catch (e) {
          reject(new Error('Erreur de parsing JSON: ' + e.message));
        }
      });
    }).on('error', reject);
  });
}

// Endpoint principal
app.get('/api/reviews', async (req, res) => {
  try {
    // Retourner le cache si encore valide
    if (cache.data && cache.timestamp && (Date.now() - cache.timestamp < CACHE_DURATION)) {
      console.log('Réponse depuis le cache');
      return res.json({ ...cache.data, cached: true });
    }

    console.log('Récupération depuis Google Places API...');
    const data = await fetchFromGoogle();

    // Mettre en cache
    cache.data = data;
    cache.timestamp = Date.now();

    res.json({ ...data, cached: false });

  } catch (err) {
    console.error('Erreur API Google:', err.message);

    // Si cache disponible même expiré, l'utiliser en fallback
    if (cache.data) {
      console.log('Utilisation du cache expiré en fallback');
      return res.json({ ...cache.data, cached: true, fallback: true });
    }

    res.status(503).json({
      error: 'Service temporairement indisponible',
      message: err.message
    });
  }
});

// Endpoint de santé
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    cache_age_minutes: cache.timestamp
      ? Math.round((Date.now() - cache.timestamp) / 60000)
      : null,
    cache_valid: cache.timestamp
      ? (Date.now() - cache.timestamp < CACHE_DURATION)
      : false
  });
});

// Vider le cache manuellement (utile pour les tests)
app.post('/api/cache/clear', (req, res) => {
  cache.data = null;
  cache.timestamp = null;
  res.json({ message: 'Cache vidé avec succès' });
});

app.listen(PORT, () => {
  console.log(`✅ Serveur démarré sur http://localhost:${PORT}`);
  console.log(`📍 Place ID: ${PLACE_ID}`);
  console.log(`⏱️  Cache: ${CACHE_DURATION / 60000} minutes`);
});
