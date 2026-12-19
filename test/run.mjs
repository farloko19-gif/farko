import worker from './engine.mjs';
const [q, city] = [process.argv[2], process.argv[3] || ''];
const url = 'https://x/api/report?q=' + encodeURIComponent(q) + '&city=' + encodeURIComponent(city);
const res = await worker.fetch(new Request(url), {}, { waitUntil() {} });
const body = await res.json();
console.log(JSON.stringify(body, null, 1));
