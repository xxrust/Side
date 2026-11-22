import {normalizeAgentRole} from './agent-roles.js';

const MASCOT_URLS=Object.freeze({
 ontology:'/role-mascot-ontology.png',
 algorithm:'/role-mascot-algorithm.png'
});

/** Render the assigned static mascot image for an Agent role. */
export function createRoleMascot(role,{size=38,compact=false}={}){
 const normalized=normalizeAgentRole(role)==='algorithm'?'algorithm':'ontology';
 const wrap=document.createElement('span');
 wrap.className=`role-mascot role-mascot-${normalized}${compact?' is-compact':''}`;
 wrap.setAttribute('aria-hidden','true');
 wrap.style.width=`${size}px`;
 wrap.style.height=`${size}px`;
 const image=document.createElement('img');
 image.src=MASCOT_URLS[normalized];
 image.width=size;
 image.height=size;
 image.alt='';
 image.draggable=false;
 image.decoding='async';
 wrap.append(image);
 return wrap;
}
