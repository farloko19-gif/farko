const UA='Shadowmap/1.0 (public-source due-diligence tool; +https://shadowmap.pages.dev)';
const url='https://nominatim.openstreetmap.org/search?q='+encodeURIComponent('Steigenberger Hotel El Tahrir, Cairo')+'&format=jsonv2&addressdetails=1&extratags=1&limit=8&accept-language=ar%2Cen';
const r=await fetch(url,{headers:{'user-agent':UA,accept:'application/json'}});
console.log('status',r.status);
const t=await r.text();
console.log(t.slice(0,500));
