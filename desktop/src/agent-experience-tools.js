import {experienceContext,experienceState,recordEngineeringExperience,importEngineeringExperience,experienceApplicability} from './engineering-experience.js';
import {createEngineeringExperienceLibrary} from './engineering-experience-library.js';
export const experienceToolNames=new Set(['get_engineering_experience','record_engineering_experience','search_engineering_experience','read_engineering_experience','save_engineering_experience','reference_engineering_experience']);
export async function executeExperienceTool(agent,name,args){
 const p=agent.p,library=agent.ui.engineeringExperienceLibrary??=createEngineeringExperienceLibrary();
 if(name==='get_engineering_experience')return experienceContext(p,{offset:args.offset,limit:args.limit});
 if(name==='record_engineering_experience'){const record=recordEngineeringExperience(p,JSON.parse(args.experience_json));agent.ui.refresh();return record;}
 if(name==='search_engineering_experience')return library.search({query:args.query||'',offset:args.offset??0,limit:args.limit??12});
 if(name==='read_engineering_experience'){const saved=await library.get(args.experience_id);return {...saved,applicability:experienceApplicability(p,saved.entry)};}
 if(name==='save_engineering_experience'){const entry=experienceState(p).records.find(e=>e.id===args.record_id);if(!entry)throw Error('本项目没有此经验记录');return library.save(entry);}
 if(name==='reference_engineering_experience'){const saved=await library.get(args.experience_id),result=importEngineeringExperience(p,saved.entry,{libraryId:saved.id,sha256:saved.sha256});agent.ui.refresh();return result;}
 throw Error('未知工程经验工具：'+name);
}
