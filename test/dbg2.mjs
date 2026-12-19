const UA='Shadowmap/1.0 (public-source due-diligence tool; +https://shadowmap.pages.dev)';
const url='https://nominatim.openstreetmap.org/search?q='+encodeURIComponent('Steigenberger Hotel El Tahrir Cairo')+'&format=jsonv2&addressdetails=1&extratags=1&limit=10&accept-language=ar%2Cen';
const r=await fetch(url,{headers:{'user-agent':UA,accept:'application/json'}});
console.log('status',r.status);
const d=await r.json();
console.log('count',d.length);
for (const i of d.slice(0,10)) console.log('-', JSON.stringify({name:i.name,type:i.type,cat:i.category,city:(i.address||{}).city,country:(i.address||{}).country,tags:Object.keys(i.extratags||{})}));
