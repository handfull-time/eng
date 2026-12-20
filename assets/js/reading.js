export const readingOptions={
  theme:[['light','밝게'],['system','시스템'],['dark','어둡게'],['paper','독서'],['contrast','고대비']],
  size:[['normal','기본 100%'],['large','크게 115%'],['largest','아주 크게 130%']],
  spacing:[['normal','기본'],['relaxed','넓게'],['wide','아주 넓게']]
};

/** Validate each preference independently, including records from older clients. */
export function readingSettings(input){
  return Object.fromEntries(Object.entries(readingOptions).map(([key,choices])=>
    [key,choices.some(([v])=>v===input?.[key])?input[key]:choices[0][0]]));
}

/** Synchronize the subject chooser and study view without modifying study records. */
export function bindReading(storage,key){
  const name=key+':reading';
  const dark=window.matchMedia('(prefers-color-scheme: dark)');
  const root=document.documentElement;
  let prefs;
  function paint(){
    const theme=prefs.theme==='system'?(dark.matches?'dark':'light'):prefs.theme;
    Object.assign(root.dataset,{theme,size:prefs.size,spacing:prefs.spacing});
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
      {light:'#185bce',dark:'#101b2c',contrast:'#000000',paper:'#f5ecd8'}[theme]);
  }
  function load(){
    try{prefs=readingSettings(JSON.parse(storage.getItem(name)));}
    catch{prefs=readingSettings();}
    paint();
    for(const field of Object.keys(prefs)){
      const control=document.querySelector('[data-reading="'+field+'"]');
      if(control) control.value=prefs[field];
    }
  }
  load();
  dark.addEventListener('change',paint);
  window.addEventListener('pageshow',e=>{if(e.persisted) load();});
  window.addEventListener('storage',e=>{if(!e.key || e.key===name) load();});
  return {
    get value(){return prefs;},
    set(field,value){
      const next=readingSettings({...prefs,[field]:value});
      storage.setItem(name,JSON.stringify(next));
      prefs=next;
      paint();
    }
  };
}
