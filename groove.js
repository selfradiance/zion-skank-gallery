(() => {
  const get = id => document.getElementById(id);
  const library = get('mixes'), genre = get('pickgenre'), search = get('searchmix');
  const entries = [...get('mixlist').children];
  function filter() {
    let matches = 0;
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    for (const row of entries) {
      const target = (row.dataset.group + ' ' + row.textContent).toLowerCase();
      row.hidden = !!((genre.value && genre.value !== row.dataset.group) || !terms.every(t => target.includes(t)));
      if (!row.hidden) matches++;
    }
    get('howmany').textContent = matches ? matches + (matches === 1 ? ' mix' : ' mixes') : 'No matches. Try another title or style.';
  }
  search.addEventListener('input',filter);
  genre.addEventListener('change',filter);
  filter();
  const openLib = () => {library.open = true;};
  get('browse').addEventListener('click',openLib);
  function fromHash(){ if (location.hash === '#mixes') openLib(); }
  addEventListener('hashchange',fromHash);
  fromHash();
  const clip=get('clip'), video=clip.querySelector('video');
  for (const button of document.querySelectorAll('[data-sample]')) {
    button.addEventListener('click', () => {
      const card=button.closest('article');
      get('cliptitle').textContent = card.querySelector('h3').textContent+' · 12 seconds';
      get('cliplink').href = card.querySelector('a').href;
      video.poster=card.querySelector('img').src;
      video.src='assets/groove/'+button.dataset.sample+'.mp4';
      clip.showModal();
      video.play().catch(()=>{});
    });
  }
  get('closeclip').onclick=()=>clip.close();
  clip.addEventListener('click',e=>{if(e.target===clip)clip.close();});
  get('cliplink').onclick=()=>clip.close();
  clip.addEventListener('close',()=>{video.pause();video.removeAttribute('src');video.load()});
  const expand=get('expand'), shelf=get('grid');
  expand.hidden=false;shelf.classList.add('condensed');
  function toggleFilms(all){
    shelf.classList.toggle('condensed',!all);
    expand.textContent=all?'Show fewer films ↑':'Show all '+shelf.children.length+' films ↓';
    expand.setAttribute('aria-expanded',String(all));
  }
  expand.onclick=()=>{const all=shelf.classList.contains('condensed');toggleFilms(all);if(!all)get('films').scrollIntoView()};
  for(const img of document.querySelectorAll('.spread img')){
    img.tabIndex=0;img.setAttribute('role','button');
    img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();img.click()}};
  }
})();

(() => {
  const input=document.getElementById('filmquery');
  if(!input)return;
  const grid=document.getElementById('grid'), more=document.getElementById('expand');
  const records=Array.from(grid.children);
  const search=records.map(card=>card.textContent.toLowerCase());
  let collapsed=grid.classList.contains('condensed');
  function findFilms(){
    const q=input.value.trim().toLowerCase(), words=q.split(/\s+/);
    if(!more.hidden) collapsed=grid.classList.contains('condensed');
    grid.classList.toggle('condensed',!q&&collapsed);
    more.hidden=Boolean(q);
    let count=0;
    records.forEach((card,i)=>{
      card.hidden=!words.every(word=>search[i].includes(word));
      if(!card.hidden)count++;
    });
    document.getElementById('filmhits').textContent=!q?'':count?count+(count===1?' film':' films'):'No films found. Try a title or style.';
  }
  input.addEventListener('input',findFilms);
  findFilms();
})();
