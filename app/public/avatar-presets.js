export const presets=[
 {id:'luna',name:'Luna',image:'/lunaflix-logo.png?v=1'},
 {id:'jaydy',name:'Jaydy',image:'/jaydy-avatar.png?v=2',autoAssign:false},
 {id:'orbit',name:'Orbit'}, {id:'fox',name:'Fox'},
 {id:'midnight',name:'Midnight'}, {id:'popcorn',name:'Popcorn'}, {id:'robot',name:'Scout'}
];
// Keep the original rotation for viewers who have never chosen a picture.
export const defaultPresets=presets.filter(p=>p.autoAssign!==false);
