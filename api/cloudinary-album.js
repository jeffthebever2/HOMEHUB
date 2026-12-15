// /api/cloudinary-album.js — Vercel Serverless Function
// GET /api/cloudinary-album?cloudName=..&tagName=..
//
// Fetches tagged assets using Cloudinary Admin API credentials.
//
// Required Vercel env vars:
//   CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
// Optional:
//   CLOUDINARY_CLOUD_NAME (default 'divxoofka'), CLOUDINARY_TAG (default 'homehub')
//
// The query string is ignored on purpose: the cloud and tag are fixed
// server-side so this endpoint can't be used to list someone else's assets.

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'divxoofka';
  const tagName   = process.env.CLOUDINARY_TAG || 'homehub';
  const apiKey    = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!apiKey || !apiSecret) {
    return res.status(500).json({ photos: [], error: 'Missing CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET env vars' });
  }

  try {
    // Cloudinary Admin API to list resources by tag name
    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/tags/${encodeURIComponent(tagName)}?max_results=500`;
    
    // Basic Authentication: api_key:api_secret
    const authHeader = 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
    
    const resp = await fetch(url, {
      headers: {
        Authorization: authHeader
      }
    });

    if (!resp.ok) {
      const errMsg = await resp.text().catch(() => 'unknown');
      return res.status(502).json({ photos: [], error: `Cloudinary API returned ${resp.status}: ${errMsg.slice(0, 200)}` });
    }

    const data = await resp.json();
    
    // Construct fully qualified high-res delivery URLs
    const photos = (data.resources || []).map(r => {
      return `https://res.cloudinary.com/${cloudName}/image/upload/v${r.version}/${r.public_id}.${r.format}`;
    });

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');
    return res.status(200).json({
      photos,
      count: photos.length,
      fetchedAt: new Date().toISOString()
    });
  } catch (e) {
    return res.status(500).json({ photos: [], error: e.message });
  }
}
