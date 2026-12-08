// Generated from workpiece-schema.js; do not edit. No runtime eval.
import helper0Module from "ajv/dist/runtime/ucs2length.js"; const helper0 = helper0Module.default || helper0Module;
"use strict";
export const validate = validate20;
export default validate20;
const schema31 = {"$schema":"https://json-schema.org/draft/2020-12/schema","title":"AgentCV compiled workpiece plan","type":"object","required":["id","execution","classificationSpec","operatorGraph","metricBindings"],"properties":{"id":{"type":"string","minLength":1},"version":{"type":["number","string"]},"execution":{"type":"object","required":["unit","inputSlots"],"properties":{"unit":{"const":"workpiece"},"dataContracts":{"enum":["required","legacy"],"description":"New schemes use required: every declared artifact and connected input has an explicit dataContract. Legacy schemes warn about untyped ports."},"multiplicity":{"type":"object","required":["mode"],"additionalProperties":false,"properties":{"mode":{"enum":["single","tray-grid","dynamic-multi"]},"rows":{"type":"integer","minimum":1},"cols":{"type":"integer","minimum":1},"slotOrder":{"enum":["row-major","col-major","custom"]},"allowEmptySlots":{"type":"boolean"},"ordering":{"enum":["reading-order","downstream-first","score-desc","area-desc"]},"borderOrOverlapPolicy":{"enum":["exclude-from-yield","unknown","ng"]},"emitPose":{"type":"boolean"},"conveyorTracking":{"type":"boolean"},"isolateInstanceFailures":{"type":"boolean"},"maxInstancesPerFrame":{"type":"integer","minimum":1}},"description":"Task-neutral frame-to-workpiece cardinality. Multiple workpieces in one frame are independent WorkpieceInstance entities by default; never encode them via hardcoded left/middle/right keys. tray-grid requires rows & cols; dynamic-multi (microscope batch defect inspection, loose-part sorting, or guided picking) forbids fake rows/cols and isolates border/overlap/focus conditions via borderOrOverlapPolicy, with emitPose and conveyorTracking strictly optional for guidance tasks. Multi-workpiece modes enforce isolateInstanceFailures=true."},"timingRequirement":{"type":"object","required":["maxUnitMs","provenance"],"properties":{"maxUnitMs":{"type":"number","exclusiveMinimum":0},"provenance":{"$ref":"#/$defs/provenance"}},"description":"Optional sourced workpiece wall-time target in milliseconds; absence asks the human and never invents a limit."},"referenceInputs":{"type":"object","additionalProperties":{"type":"string","minLength":1},"description":"Fixed reference assets, slot to image ID. These are not workpiece views or regression units; Python references[slot] and reference_records[slot] expose actual pixels and provenance."},"inputSlots":{"type":"array","minItems":1,"items":{"type":"object","required":["id","required"],"properties":{"id":{"type":"string","minLength":1},"required":{"type":"boolean"}}}},"resourceInputs":{"type":"object","additionalProperties":{"type":"object","required":["sha256","size","name"],"additionalProperties":false,"properties":{"sha256":{"type":"string","pattern":"^[a-f0-9]{64}$"},"size":{"type":"integer","minimum":1,"maximum":67108864},"name":{"type":"string","minLength":1,"maxLength":300}}}}}},"classificationSpec":{"$ref":"#/$defs/classification"},"operatorGraph":{"type":"object","required":["nodes","edges"],"properties":{"nodes":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/node"}},"edges":{"type":"array","items":{"type":"object","required":["from","to"],"properties":{"from":{"type":"string","minLength":1},"to":{"type":"string","minLength":1}}}}}},"metricBindings":{"type":"array","items":{"type":"object","required":["metric","nodeId","path"],"properties":{"metric":{"type":"string","minLength":1},"nodeId":{"type":"string","minLength":1},"path":{"type":"string","minLength":1,"description":"Dot path within the actual producer run.result, not an image ID or filename."},"quantityId":{"type":"string","minLength":1}}}},"understanding":{"type":"object","required":["revision","fingerprint","aboutIds"],"additionalProperties":false,"properties":{"revision":{"type":"integer","minimum":1},"fingerprint":{"type":"string","minLength":1,"maxLength":200},"aboutIds":{"type":"array","minItems":1,"maxItems":256,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":200}}}}},"$defs":{"decisionEvidence":{"type":"array","minItems":1,"items":{"type":"object","required":["nodeId","artifactId"],"properties":{"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1},"label":{"type":"string"}}},"description":"Explicit image references in this scheme. Categories use these for OK/fallback; matched rules use them for NG; metrics use them when missing. Resolved only against the same workpiece execution."},"provenance":{"type":"object","required":["type","ref","status"],"properties":{"type":{"enum":["human","document","agent-inference"]},"ref":{"type":"string","minLength":1},"status":{"enum":["confirmed","inferred"]},"authorization":{"type":"string","minLength":1,"description":"Required for agent-inference, which must retain inferred status."}}},"interval":{"type":"object","required":["min","max","includeMin","includeMax"],"properties":{"min":{"type":"number"},"max":{"type":"number"},"includeMin":{"type":"boolean"},"includeMax":{"type":"boolean"}}},"condition":{"oneOf":[{"type":"object","required":["metric","equals"],"additionalProperties":false,"properties":{"metric":{"type":"string","minLength":1},"equals":{"type":["number","boolean","string"]}}},{"type":"object","required":["metric","in"],"additionalProperties":false,"properties":{"metric":{"type":"string","minLength":1},"in":{"type":"array","minItems":1,"items":{"type":["number","boolean","string"]}}}},{"type":"object","required":["metric","interval"],"additionalProperties":false,"properties":{"metric":{"type":"string","minLength":1},"interval":{"$ref":"#/$defs/interval"}}},{"type":"object","required":["all"],"additionalProperties":false,"properties":{"all":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/condition"}}}},{"type":"object","required":["any"],"additionalProperties":false,"properties":{"any":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/condition"}}}},{"type":"object","required":["not"],"additionalProperties":false,"properties":{"not":{"$ref":"#/$defs/condition"}}}]},"metric":{"type":"object","required":["id"],"properties":{"id":{"type":"string","minLength":1},"evidence":{"$ref":"#/$defs/decisionEvidence"},"type":{"enum":["number","boolean","enum"],"default":"number"},"unit":{"type":"string"},"range":{"type":"object","required":["min","max"],"properties":{"min":{"type":"number"},"max":{"type":"number"}}},"values":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string"}}},"description":"number requires unit and finite range min<max. boolean requires no numeric encoding. enum requires finite values. Compiler enforces conditional requirements."},"classification":{"type":"object","description":"One classification decision per specification. Rules, missing mappings and fallback are conditions on outgoing category branches, never extra operator nodes. Final category aggregation and rule-conflict priority remain explicit. Independent sequential algorithm decisions remain in their own procedures.","required":["schema","id","provenance","categories","metrics","rules","coverage","missing","conflicts","aggregation","fault"],"properties":{"schema":{"const":"agentcv-classification-spec-1"},"id":{"type":"string","minLength":1},"provenance":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/provenance"}},"categories":{"type":"array","minItems":1,"items":{"type":"object","required":["id","label","quality"],"properties":{"id":{"type":"string","minLength":1},"label":{"type":"string","minLength":1},"evidence":{"$ref":"#/$defs/decisionEvidence"},"quality":{"enum":["good","bad","undetermined"]}}}},"metrics":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/metric"}},"rules":{"type":"array","minItems":1,"items":{"type":"object","required":["id","categoryId","when"],"properties":{"id":{"type":"string","minLength":1},"categoryId":{"type":"string","minLength":1},"label":{"type":"string"},"evidence":{"$ref":"#/$defs/decisionEvidence"},"defectLabels":{"type":"array","items":{"type":"string","minLength":1}},"when":{"$ref":"#/$defs/condition"}}}},"coverage":{"type":"object","required":["policy"],"properties":{"policy":{"enum":["exhaustive","fallback"]},"fallbackCategoryId":{"type":"string","minLength":1}},"description":"Compound all/any/not requires explicit fallback; simple numeric intervals and discrete domains can be checked for exhaustive coverage."},"missing":{"type":"object","required":["NOT_FOUND","MISSING","SKIPPED"],"properties":{"NOT_FOUND":{"type":"string","minLength":1},"MISSING":{"type":"string","minLength":1},"SKIPPED":{"type":"string","minLength":1}}},"conflicts":{"type":"object","required":["mode"],"properties":{"mode":{"enum":["priority","multilabel"]},"priority":{"type":"array","items":{"type":"string","minLength":1}}}},"aggregation":{"type":"object","description":"Exactly one final category. priority orders all categories. Legacy all-good is accepted only for one metric with priority rules, where uniqueness is provable; multilabel is never a final exit.","required":["mode"],"properties":{"mode":{"enum":["all-good","priority"]},"priority":{"type":"array","items":{"type":"string","minLength":1}}}},"fault":{"type":"object","required":["exit"],"properties":{"exit":{"const":"FAULT"}}}}},"selector":{"oneOf":[{"type":"object","required":["kind","type","id"],"properties":{"kind":{"const":"artifact"},"type":{"enum":["image","evidence","file"]},"id":{"type":"string","minLength":1}}},{"type":"object","required":["kind","id"],"properties":{"kind":{"const":"gate"},"id":{"type":"string","minLength":1}}},{"type":"object","required":["kind"],"properties":{"kind":{"const":"execution-status"}}}]},"justification":{"type":"object","description":"Optional legacy explanation and explicit references. New prose uses documentation."},"node":{"type":"object","required":["id","expected_outputs"],"anyOf":[{"required":["code"]},{"required":["nativePlan"]}],"properties":{"id":{"type":"string","minLength":1},"title":{"type":"string"},"parentId":{"type":"string","minLength":1,"description":"At most three engineering node levels; graph container and internal operators do not add levels. Parent purpose validity aggregates descendants, and the parent own execution record remains separate and immutable."},"code":{"type":"string","minLength":1,"description":"Optional arbitrary runnable Python. Use this only when the node has no nativePlan."},"nativePlan":{"type":"object","required":["backend","plan"],"properties":{"backend":{"const":"rust-native"},"plan":{"type":"object","required":["nodes"],"properties":{"nodes":{"type":"array","minItems":1,"items":{"type":"object","required":["op"],"properties":{"op":{"type":"string","minLength":1},"params":{"type":"object"}}}}}}},"description":"Typed Rust execution plan. Its backend is explicit and is preferred over Python."},"executionBackend":{"enum":["rust-native","python-extension"],"description":"Resolved backend recorded for audit; nativePlan is required for rust-native."},"parameters":{"type":"object"},"expected_outputs":{"type":"array","minItems":1,"maxItems":48,"items":{"type":"object","required":["id","type"],"properties":{"id":{"type":"string","minLength":1,"pattern":"^[A-Za-z0-9_.-]{1,120}$"},"type":{"enum":["image","evidence","file"]},"dataContract":{"title":"AgentCV node data contract","description":"Explicit port meaning. Exact kind, frame and units must agree across an edge; no implicit conversion. Geometry JSON repeats coordinates; measurements contain value/unit; homography contains matrix/from/to. Contracts do not prove algorithm accuracy.","anyOf":[{"type":"object","properties":{"kind":{"enum":["image","mask"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["points","contours","roi"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"homography"},"from":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false},"to":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","from","to"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"measurement"},"unit":{"type":"string","minLength":1}},"required":["kind","unit"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"classification"},"categories":{"type":"array","items":{"type":"string","minLength":1},"minItems":1,"uniqueItems":true}},"required":["kind","categories"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["json","file"]}},"required":["kind"],"additionalProperties":false}]},"role":{"enum":["result","intermediate"]},"meaning":{"type":"object","required":["aboutIds","role"],"additionalProperties":false,"properties":{"aboutIds":{"type":"array","minItems":1,"maxItems":256,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":200}},"role":{"enum":["observation","estimate","measurement","context"]}}}}}},"inputs":{"type":"object","additionalProperties":{"type":"object","required":["nodeId","artifactId"],"properties":{"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1},"dataContract":{"title":"AgentCV node data contract","description":"Explicit port meaning. Exact kind, frame and units must agree across an edge; no implicit conversion. Geometry JSON repeats coordinates; measurements contain value/unit; homography contains matrix/from/to. Contracts do not prove algorithm accuracy.","anyOf":[{"type":"object","properties":{"kind":{"enum":["image","mask"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["points","contours","roi"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"homography"},"from":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false},"to":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","from","to"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"measurement"},"unit":{"type":"string","minLength":1}},"required":["kind","unit"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"classification"},"categories":{"type":"array","items":{"type":"string","minLength":1},"minItems":1,"uniqueItems":true}},"required":["kind","categories"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["json","file"]}},"required":["kind"],"additionalProperties":false}]},"meaning":{"type":"object","required":["aboutIds","role"],"additionalProperties":false,"properties":{"aboutIds":{"type":"array","minItems":1,"maxItems":256,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":200}},"role":{"enum":["observation","estimate","measurement","context"]}}}}},"description":"Each slot needs a matching graph edge and actual declared upstream artifact. Python receives upstream[slot].artifact.data or upstream[slot].image."},"when":{"type":"object","required":["nodeId","status"],"properties":{"nodeId":{"type":"string","minLength":1},"status":{"enum":["VALID","NOT_FOUND","FAULT","COMPLETED"]}}},"prerequisites":{"type":"object","properties":{"anyOf":{"type":"array","items":{"type":"string","minLength":1}}}},"documentation":{"type":"string","maxLength":64000,"description":"自由 Markdown 节点文章：从检测实体、缺陷或关系的本质出发，把特征定位、身份依据、数值量测与实际判定讲清楚。按需配可追溯实测图及自包含 HTML/SVG 原理图解，区分实测、推估与示意；无固定栏目，不虚构试验。"},"justification":{"$ref":"#/$defs/justification"},"aboutIds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"executionScope":{"enum":["frame","per-instance","frame-reduce"],"description":"Recommended three-stage multi-workpiece execution scope: frame (1x full-frame preprocessing/discovery), per-instance (ForEach fan-out over 0..N independent WorkpieceInstance items with host-enforced fault isolation), or frame-reduce (frame-level aggregation/overlay/output)."},"forEach":{"type":"object","required":["fromSlot","itemsPath"],"additionalProperties":false,"properties":{"fromSlot":{"type":"string","minLength":1},"itemsPath":{"type":"string","minLength":1},"idField":{"type":"string","minLength":1},"conditionField":{"type":"string","minLength":1},"isolateFailures":{"type":"boolean"},"skipNonEvaluable":{"type":"boolean"}},"description":"Declarative instance-level ForEach fan-out binding. Recommended for multi-workpiece pipelines so downstream nodes implement pure single-workpiece logic with in-process host-enforced per-instance fault isolation (for_each_instance) and explicit loop rendering on the flowchart."},"disabled":{"type":"boolean","description":"When true, masks this operator node during testing (displayed gray in the flowchart and skipped with reason NODE_DISABLED) while keeping its declared metrics, rules, and category exits in the scheme."}}},"unit":{"type":"object","required":["id","imageIds"],"properties":{"id":{"type":"string","minLength":1},"imageIds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"views":{"type":"object","additionalProperties":{"type":"string","minLength":1}},"expected":{"type":"object","required":["categoryIds","provenance"],"properties":{"categoryIds":{"type":"array","items":{"type":"string","minLength":1},"minItems":1,"maxItems":1,"uniqueItems":true},"provenance":{"type":"object","required":["type","status","ref"],"properties":{"type":{"const":"human"},"status":{"const":"confirmed"},"ref":{"type":"string","minLength":1}}}}}},"description":"One capture unit (normally one image; multi-view uses named views matching execution.inputSlots for the SAME physical workpiece/frame). When execution.multiplicity.mode is tray-grid or dynamic-multi, one capture frame fans out into 0..N independent WorkpieceInstance evaluations."}}};
const schema32 = {"type":"object","required":["type","ref","status"],"properties":{"type":{"enum":["human","document","agent-inference"]},"ref":{"type":"string","minLength":1},"status":{"enum":["confirmed","inferred"]},"authorization":{"type":"string","minLength":1,"description":"Required for agent-inference, which must retain inferred status."}}};
const func1 = helper0;
const func2 = Object.prototype.hasOwnProperty;
const pattern4 = new RegExp("^[a-f0-9]{64}$", "u");
const schema33 = {"type":"object","description":"One classification decision per specification. Rules, missing mappings and fallback are conditions on outgoing category branches, never extra operator nodes. Final category aggregation and rule-conflict priority remain explicit. Independent sequential algorithm decisions remain in their own procedures.","required":["schema","id","provenance","categories","metrics","rules","coverage","missing","conflicts","aggregation","fault"],"properties":{"schema":{"const":"agentcv-classification-spec-1"},"id":{"type":"string","minLength":1},"provenance":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/provenance"}},"categories":{"type":"array","minItems":1,"items":{"type":"object","required":["id","label","quality"],"properties":{"id":{"type":"string","minLength":1},"label":{"type":"string","minLength":1},"evidence":{"$ref":"#/$defs/decisionEvidence"},"quality":{"enum":["good","bad","undetermined"]}}}},"metrics":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/metric"}},"rules":{"type":"array","minItems":1,"items":{"type":"object","required":["id","categoryId","when"],"properties":{"id":{"type":"string","minLength":1},"categoryId":{"type":"string","minLength":1},"label":{"type":"string"},"evidence":{"$ref":"#/$defs/decisionEvidence"},"defectLabels":{"type":"array","items":{"type":"string","minLength":1}},"when":{"$ref":"#/$defs/condition"}}}},"coverage":{"type":"object","required":["policy"],"properties":{"policy":{"enum":["exhaustive","fallback"]},"fallbackCategoryId":{"type":"string","minLength":1}},"description":"Compound all/any/not requires explicit fallback; simple numeric intervals and discrete domains can be checked for exhaustive coverage."},"missing":{"type":"object","required":["NOT_FOUND","MISSING","SKIPPED"],"properties":{"NOT_FOUND":{"type":"string","minLength":1},"MISSING":{"type":"string","minLength":1},"SKIPPED":{"type":"string","minLength":1}}},"conflicts":{"type":"object","required":["mode"],"properties":{"mode":{"enum":["priority","multilabel"]},"priority":{"type":"array","items":{"type":"string","minLength":1}}}},"aggregation":{"type":"object","description":"Exactly one final category. priority orders all categories. Legacy all-good is accepted only for one metric with priority rules, where uniqueness is provable; multilabel is never a final exit.","required":["mode"],"properties":{"mode":{"enum":["all-good","priority"]},"priority":{"type":"array","items":{"type":"string","minLength":1}}}},"fault":{"type":"object","required":["exit"],"properties":{"exit":{"const":"FAULT"}}}}};
const schema35 = {"type":"array","minItems":1,"items":{"type":"object","required":["nodeId","artifactId"],"properties":{"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1},"label":{"type":"string"}}},"description":"Explicit image references in this scheme. Categories use these for OK/fallback; matched rules use them for NG; metrics use them when missing. Resolved only against the same workpiece execution."};
const schema36 = {"type":"object","required":["id"],"properties":{"id":{"type":"string","minLength":1},"evidence":{"$ref":"#/$defs/decisionEvidence"},"type":{"enum":["number","boolean","enum"],"default":"number"},"unit":{"type":"string"},"range":{"type":"object","required":["min","max"],"properties":{"min":{"type":"number"},"max":{"type":"number"}}},"values":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string"}}},"description":"number requires unit and finite range min<max. boolean requires no numeric encoding. enum requires finite values. Compiler enforces conditional requirements."};

function validate22(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate22.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.id === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.id !== undefined){
let data0 = data.id;
if(typeof data0 === "string"){
if(func1(data0) < 1){
const err1 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.evidence !== undefined){
let data1 = data.evidence;
if(Array.isArray(data1)){
if(data1.length < 1){
const err3 = {instancePath:instancePath+"/evidence",schemaPath:"#/$defs/decisionEvidence/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
let data2 = data1[i0];
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if(data2.nodeId === undefined){
const err4 = {instancePath:instancePath+"/evidence/" + i0,schemaPath:"#/$defs/decisionEvidence/items/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(data2.artifactId === undefined){
const err5 = {instancePath:instancePath+"/evidence/" + i0,schemaPath:"#/$defs/decisionEvidence/items/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(data2.nodeId !== undefined){
let data3 = data2.nodeId;
if(typeof data3 === "string"){
if(func1(data3) < 1){
const err6 = {instancePath:instancePath+"/evidence/" + i0+"/nodeId",schemaPath:"#/$defs/decisionEvidence/items/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/evidence/" + i0+"/nodeId",schemaPath:"#/$defs/decisionEvidence/items/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data2.artifactId !== undefined){
let data4 = data2.artifactId;
if(typeof data4 === "string"){
if(func1(data4) < 1){
const err8 = {instancePath:instancePath+"/evidence/" + i0+"/artifactId",schemaPath:"#/$defs/decisionEvidence/items/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/evidence/" + i0+"/artifactId",schemaPath:"#/$defs/decisionEvidence/items/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data2.label !== undefined){
if(typeof data2.label !== "string"){
const err10 = {instancePath:instancePath+"/evidence/" + i0+"/label",schemaPath:"#/$defs/decisionEvidence/items/properties/label/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
}
else {
const err11 = {instancePath:instancePath+"/evidence/" + i0,schemaPath:"#/$defs/decisionEvidence/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
}
else {
const err12 = {instancePath:instancePath+"/evidence",schemaPath:"#/$defs/decisionEvidence/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
if(data.type !== undefined){
let data6 = data.type;
if(!(((data6 === "number") || (data6 === "boolean")) || (data6 === "enum"))){
const err13 = {instancePath:instancePath+"/type",schemaPath:"#/properties/type/enum",keyword:"enum",params:{allowedValues: schema36.properties.type.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data.unit !== undefined){
if(typeof data.unit !== "string"){
const err14 = {instancePath:instancePath+"/unit",schemaPath:"#/properties/unit/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
if(data.range !== undefined){
let data8 = data.range;
if(data8 && typeof data8 == "object" && !Array.isArray(data8)){
if(data8.min === undefined){
const err15 = {instancePath:instancePath+"/range",schemaPath:"#/properties/range/required",keyword:"required",params:{missingProperty: "min"},message:"must have required property '"+"min"+"'"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(data8.max === undefined){
const err16 = {instancePath:instancePath+"/range",schemaPath:"#/properties/range/required",keyword:"required",params:{missingProperty: "max"},message:"must have required property '"+"max"+"'"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
if(data8.min !== undefined){
if(!(typeof data8.min == "number")){
const err17 = {instancePath:instancePath+"/range/min",schemaPath:"#/properties/range/properties/min/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data8.max !== undefined){
if(!(typeof data8.max == "number")){
const err18 = {instancePath:instancePath+"/range/max",schemaPath:"#/properties/range/properties/max/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
}
else {
const err19 = {instancePath:instancePath+"/range",schemaPath:"#/properties/range/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data.values !== undefined){
let data11 = data.values;
if(Array.isArray(data11)){
if(data11.length < 1){
const err20 = {instancePath:instancePath+"/values",schemaPath:"#/properties/values/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
const len1 = data11.length;
for(let i1=0; i1<len1; i1++){
if(typeof data11[i1] !== "string"){
const err21 = {instancePath:instancePath+"/values/" + i1,schemaPath:"#/properties/values/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
let i2 = data11.length;
let j0;
if(i2 > 1){
const indices0 = {};
for(;i2--;){
let item0 = data11[i2];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err22 = {instancePath:instancePath+"/values",schemaPath:"#/properties/values/uniqueItems",keyword:"uniqueItems",params:{i: i2, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i2+" are identical)"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
break;
}
indices0[item0] = i2;
}
}
}
else {
const err23 = {instancePath:instancePath+"/values",schemaPath:"#/properties/values/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
}
else {
const err24 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
validate22.errors = vErrors;
return errors === 0;
}
validate22.evaluated = {"props":{"id":true,"evidence":true,"type":true,"unit":true,"range":true,"values":true},"dynamicProps":false,"dynamicItems":false};

const schema39 = {"oneOf":[{"type":"object","required":["metric","equals"],"additionalProperties":false,"properties":{"metric":{"type":"string","minLength":1},"equals":{"type":["number","boolean","string"]}}},{"type":"object","required":["metric","in"],"additionalProperties":false,"properties":{"metric":{"type":"string","minLength":1},"in":{"type":"array","minItems":1,"items":{"type":["number","boolean","string"]}}}},{"type":"object","required":["metric","interval"],"additionalProperties":false,"properties":{"metric":{"type":"string","minLength":1},"interval":{"$ref":"#/$defs/interval"}}},{"type":"object","required":["all"],"additionalProperties":false,"properties":{"all":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/condition"}}}},{"type":"object","required":["any"],"additionalProperties":false,"properties":{"any":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/condition"}}}},{"type":"object","required":["not"],"additionalProperties":false,"properties":{"not":{"$ref":"#/$defs/condition"}}}]};
const schema40 = {"type":"object","required":["min","max","includeMin","includeMax"],"properties":{"min":{"type":"number"},"max":{"type":"number"},"includeMin":{"type":"boolean"},"includeMax":{"type":"boolean"}}};
const wrapper0 = {validate: validate24};

function validate24(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate24.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
let passing0 = null;
const _errs1 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.metric === undefined){
const err0 = {instancePath,schemaPath:"#/oneOf/0/required",keyword:"required",params:{missingProperty: "metric"},message:"must have required property '"+"metric"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.equals === undefined){
const err1 = {instancePath,schemaPath:"#/oneOf/0/required",keyword:"required",params:{missingProperty: "equals"},message:"must have required property '"+"equals"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!((key0 === "metric") || (key0 === "equals"))){
const err2 = {instancePath,schemaPath:"#/oneOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.metric !== undefined){
let data0 = data.metric;
if(typeof data0 === "string"){
if(func1(data0) < 1){
const err3 = {instancePath:instancePath+"/metric",schemaPath:"#/oneOf/0/properties/metric/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/metric",schemaPath:"#/oneOf/0/properties/metric/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.equals !== undefined){
let data1 = data.equals;
if(((!(typeof data1 == "number")) && (typeof data1 !== "boolean")) && (typeof data1 !== "string")){
const err5 = {instancePath:instancePath+"/equals",schemaPath:"#/oneOf/0/properties/equals/type",keyword:"type",params:{type: schema39.oneOf[0].properties.equals.type},message:"must be number,boolean,string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
}
else {
const err6 = {instancePath,schemaPath:"#/oneOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
var _valid0 = _errs1 === errors;
if(_valid0){
valid0 = true;
passing0 = 0;
var props0 = true;
}
const _errs8 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.metric === undefined){
const err7 = {instancePath,schemaPath:"#/oneOf/1/required",keyword:"required",params:{missingProperty: "metric"},message:"must have required property '"+"metric"+"'"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
if(data.in === undefined){
const err8 = {instancePath,schemaPath:"#/oneOf/1/required",keyword:"required",params:{missingProperty: "in"},message:"must have required property '"+"in"+"'"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
for(const key1 in data){
if(!((key1 === "metric") || (key1 === "in"))){
const err9 = {instancePath,schemaPath:"#/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data.metric !== undefined){
let data2 = data.metric;
if(typeof data2 === "string"){
if(func1(data2) < 1){
const err10 = {instancePath:instancePath+"/metric",schemaPath:"#/oneOf/1/properties/metric/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
else {
const err11 = {instancePath:instancePath+"/metric",schemaPath:"#/oneOf/1/properties/metric/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data.in !== undefined){
let data3 = data.in;
if(Array.isArray(data3)){
if(data3.length < 1){
const err12 = {instancePath:instancePath+"/in",schemaPath:"#/oneOf/1/properties/in/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
const len0 = data3.length;
for(let i0=0; i0<len0; i0++){
let data4 = data3[i0];
if(((!(typeof data4 == "number")) && (typeof data4 !== "boolean")) && (typeof data4 !== "string")){
const err13 = {instancePath:instancePath+"/in/" + i0,schemaPath:"#/oneOf/1/properties/in/items/type",keyword:"type",params:{type: schema39.oneOf[1].properties.in.items.type},message:"must be number,boolean,string"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
}
else {
const err14 = {instancePath:instancePath+"/in",schemaPath:"#/oneOf/1/properties/in/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
}
else {
const err15 = {instancePath,schemaPath:"#/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
var _valid0 = _errs8 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid0 = true;
passing0 = 1;
if(props0 !== true){
props0 = true;
}
}
const _errs17 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.metric === undefined){
const err16 = {instancePath,schemaPath:"#/oneOf/2/required",keyword:"required",params:{missingProperty: "metric"},message:"must have required property '"+"metric"+"'"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
if(data.interval === undefined){
const err17 = {instancePath,schemaPath:"#/oneOf/2/required",keyword:"required",params:{missingProperty: "interval"},message:"must have required property '"+"interval"+"'"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
for(const key2 in data){
if(!((key2 === "metric") || (key2 === "interval"))){
const err18 = {instancePath,schemaPath:"#/oneOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
if(data.metric !== undefined){
let data5 = data.metric;
if(typeof data5 === "string"){
if(func1(data5) < 1){
const err19 = {instancePath:instancePath+"/metric",schemaPath:"#/oneOf/2/properties/metric/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
else {
const err20 = {instancePath:instancePath+"/metric",schemaPath:"#/oneOf/2/properties/metric/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
if(data.interval !== undefined){
let data6 = data.interval;
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
if(data6.min === undefined){
const err21 = {instancePath:instancePath+"/interval",schemaPath:"#/$defs/interval/required",keyword:"required",params:{missingProperty: "min"},message:"must have required property '"+"min"+"'"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
if(data6.max === undefined){
const err22 = {instancePath:instancePath+"/interval",schemaPath:"#/$defs/interval/required",keyword:"required",params:{missingProperty: "max"},message:"must have required property '"+"max"+"'"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
if(data6.includeMin === undefined){
const err23 = {instancePath:instancePath+"/interval",schemaPath:"#/$defs/interval/required",keyword:"required",params:{missingProperty: "includeMin"},message:"must have required property '"+"includeMin"+"'"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
if(data6.includeMax === undefined){
const err24 = {instancePath:instancePath+"/interval",schemaPath:"#/$defs/interval/required",keyword:"required",params:{missingProperty: "includeMax"},message:"must have required property '"+"includeMax"+"'"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
if(data6.min !== undefined){
if(!(typeof data6.min == "number")){
const err25 = {instancePath:instancePath+"/interval/min",schemaPath:"#/$defs/interval/properties/min/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data6.max !== undefined){
if(!(typeof data6.max == "number")){
const err26 = {instancePath:instancePath+"/interval/max",schemaPath:"#/$defs/interval/properties/max/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
if(data6.includeMin !== undefined){
if(typeof data6.includeMin !== "boolean"){
const err27 = {instancePath:instancePath+"/interval/includeMin",schemaPath:"#/$defs/interval/properties/includeMin/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
if(data6.includeMax !== undefined){
if(typeof data6.includeMax !== "boolean"){
const err28 = {instancePath:instancePath+"/interval/includeMax",schemaPath:"#/$defs/interval/properties/includeMax/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
}
else {
const err29 = {instancePath:instancePath+"/interval",schemaPath:"#/$defs/interval/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
}
else {
const err30 = {instancePath,schemaPath:"#/oneOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
var _valid0 = _errs17 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 2];
}
else {
if(_valid0){
valid0 = true;
passing0 = 2;
if(props0 !== true){
props0 = true;
}
}
const _errs33 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.all === undefined){
const err31 = {instancePath,schemaPath:"#/oneOf/3/required",keyword:"required",params:{missingProperty: "all"},message:"must have required property '"+"all"+"'"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
for(const key3 in data){
if(!(key3 === "all")){
const err32 = {instancePath,schemaPath:"#/oneOf/3/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
if(data.all !== undefined){
let data11 = data.all;
if(Array.isArray(data11)){
if(data11.length < 1){
const err33 = {instancePath:instancePath+"/all",schemaPath:"#/oneOf/3/properties/all/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
const len1 = data11.length;
for(let i1=0; i1<len1; i1++){
if(!(wrapper0.validate(data11[i1], {instancePath:instancePath+"/all/" + i1,parentData:data11,parentDataProperty:i1,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? wrapper0.validate.errors : vErrors.concat(wrapper0.validate.errors);
errors = vErrors.length;
}
}
}
else {
const err34 = {instancePath:instancePath+"/all",schemaPath:"#/oneOf/3/properties/all/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
}
else {
const err35 = {instancePath,schemaPath:"#/oneOf/3/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
var _valid0 = _errs33 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 3];
}
else {
if(_valid0){
valid0 = true;
passing0 = 3;
if(props0 !== true){
props0 = true;
}
}
const _errs39 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.any === undefined){
const err36 = {instancePath,schemaPath:"#/oneOf/4/required",keyword:"required",params:{missingProperty: "any"},message:"must have required property '"+"any"+"'"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
for(const key4 in data){
if(!(key4 === "any")){
const err37 = {instancePath,schemaPath:"#/oneOf/4/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key4},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
if(data.any !== undefined){
let data13 = data.any;
if(Array.isArray(data13)){
if(data13.length < 1){
const err38 = {instancePath:instancePath+"/any",schemaPath:"#/oneOf/4/properties/any/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
const len2 = data13.length;
for(let i2=0; i2<len2; i2++){
if(!(wrapper0.validate(data13[i2], {instancePath:instancePath+"/any/" + i2,parentData:data13,parentDataProperty:i2,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? wrapper0.validate.errors : vErrors.concat(wrapper0.validate.errors);
errors = vErrors.length;
}
}
}
else {
const err39 = {instancePath:instancePath+"/any",schemaPath:"#/oneOf/4/properties/any/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
}
else {
const err40 = {instancePath,schemaPath:"#/oneOf/4/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
var _valid0 = _errs39 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 4];
}
else {
if(_valid0){
valid0 = true;
passing0 = 4;
if(props0 !== true){
props0 = true;
}
}
const _errs45 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.not === undefined){
const err41 = {instancePath,schemaPath:"#/oneOf/5/required",keyword:"required",params:{missingProperty: "not"},message:"must have required property '"+"not"+"'"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
for(const key5 in data){
if(!(key5 === "not")){
const err42 = {instancePath,schemaPath:"#/oneOf/5/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key5},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
if(data.not !== undefined){
if(!(wrapper0.validate(data.not, {instancePath:instancePath+"/not",parentData:data,parentDataProperty:"not",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? wrapper0.validate.errors : vErrors.concat(wrapper0.validate.errors);
errors = vErrors.length;
}
}
}
else {
const err43 = {instancePath,schemaPath:"#/oneOf/5/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
var _valid0 = _errs45 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 5];
}
else {
if(_valid0){
valid0 = true;
passing0 = 5;
if(props0 !== true){
props0 = true;
}
}
}
}
}
}
}
if(!valid0){
const err44 = {instancePath,schemaPath:"#/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate24.errors = vErrors;
evaluated0.props = props0;
return errors === 0;
}
validate24.evaluated = {"dynamicProps":true,"dynamicItems":false};


function validate21(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate21.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.schema === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "schema"},message:"must have required property '"+"schema"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.id === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.provenance === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "provenance"},message:"must have required property '"+"provenance"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data.categories === undefined){
const err3 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "categories"},message:"must have required property '"+"categories"+"'"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if(data.metrics === undefined){
const err4 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "metrics"},message:"must have required property '"+"metrics"+"'"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(data.rules === undefined){
const err5 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "rules"},message:"must have required property '"+"rules"+"'"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(data.coverage === undefined){
const err6 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "coverage"},message:"must have required property '"+"coverage"+"'"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
if(data.missing === undefined){
const err7 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "missing"},message:"must have required property '"+"missing"+"'"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
if(data.conflicts === undefined){
const err8 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "conflicts"},message:"must have required property '"+"conflicts"+"'"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
if(data.aggregation === undefined){
const err9 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "aggregation"},message:"must have required property '"+"aggregation"+"'"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
if(data.fault === undefined){
const err10 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "fault"},message:"must have required property '"+"fault"+"'"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if(data.schema !== undefined){
if("agentcv-classification-spec-1" !== data.schema){
const err11 = {instancePath:instancePath+"/schema",schemaPath:"#/properties/schema/const",keyword:"const",params:{allowedValue: "agentcv-classification-spec-1"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data.id !== undefined){
let data1 = data.id;
if(typeof data1 === "string"){
if(func1(data1) < 1){
const err12 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
else {
const err13 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data.provenance !== undefined){
let data2 = data.provenance;
if(Array.isArray(data2)){
if(data2.length < 1){
const err14 = {instancePath:instancePath+"/provenance",schemaPath:"#/properties/provenance/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
if(data3.type === undefined){
const err15 = {instancePath:instancePath+"/provenance/" + i0,schemaPath:"#/$defs/provenance/required",keyword:"required",params:{missingProperty: "type"},message:"must have required property '"+"type"+"'"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(data3.ref === undefined){
const err16 = {instancePath:instancePath+"/provenance/" + i0,schemaPath:"#/$defs/provenance/required",keyword:"required",params:{missingProperty: "ref"},message:"must have required property '"+"ref"+"'"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
if(data3.status === undefined){
const err17 = {instancePath:instancePath+"/provenance/" + i0,schemaPath:"#/$defs/provenance/required",keyword:"required",params:{missingProperty: "status"},message:"must have required property '"+"status"+"'"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
if(data3.type !== undefined){
let data4 = data3.type;
if(!(((data4 === "human") || (data4 === "document")) || (data4 === "agent-inference"))){
const err18 = {instancePath:instancePath+"/provenance/" + i0+"/type",schemaPath:"#/$defs/provenance/properties/type/enum",keyword:"enum",params:{allowedValues: schema32.properties.type.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
if(data3.ref !== undefined){
let data5 = data3.ref;
if(typeof data5 === "string"){
if(func1(data5) < 1){
const err19 = {instancePath:instancePath+"/provenance/" + i0+"/ref",schemaPath:"#/$defs/provenance/properties/ref/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
else {
const err20 = {instancePath:instancePath+"/provenance/" + i0+"/ref",schemaPath:"#/$defs/provenance/properties/ref/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
if(data3.status !== undefined){
let data6 = data3.status;
if(!((data6 === "confirmed") || (data6 === "inferred"))){
const err21 = {instancePath:instancePath+"/provenance/" + i0+"/status",schemaPath:"#/$defs/provenance/properties/status/enum",keyword:"enum",params:{allowedValues: schema32.properties.status.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
if(data3.authorization !== undefined){
let data7 = data3.authorization;
if(typeof data7 === "string"){
if(func1(data7) < 1){
const err22 = {instancePath:instancePath+"/provenance/" + i0+"/authorization",schemaPath:"#/$defs/provenance/properties/authorization/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
else {
const err23 = {instancePath:instancePath+"/provenance/" + i0+"/authorization",schemaPath:"#/$defs/provenance/properties/authorization/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
}
else {
const err24 = {instancePath:instancePath+"/provenance/" + i0,schemaPath:"#/$defs/provenance/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
}
else {
const err25 = {instancePath:instancePath+"/provenance",schemaPath:"#/properties/provenance/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data.categories !== undefined){
let data8 = data.categories;
if(Array.isArray(data8)){
if(data8.length < 1){
const err26 = {instancePath:instancePath+"/categories",schemaPath:"#/properties/categories/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
const len1 = data8.length;
for(let i1=0; i1<len1; i1++){
let data9 = data8[i1];
if(data9 && typeof data9 == "object" && !Array.isArray(data9)){
if(data9.id === undefined){
const err27 = {instancePath:instancePath+"/categories/" + i1,schemaPath:"#/properties/categories/items/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
if(data9.label === undefined){
const err28 = {instancePath:instancePath+"/categories/" + i1,schemaPath:"#/properties/categories/items/required",keyword:"required",params:{missingProperty: "label"},message:"must have required property '"+"label"+"'"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
if(data9.quality === undefined){
const err29 = {instancePath:instancePath+"/categories/" + i1,schemaPath:"#/properties/categories/items/required",keyword:"required",params:{missingProperty: "quality"},message:"must have required property '"+"quality"+"'"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
if(data9.id !== undefined){
let data10 = data9.id;
if(typeof data10 === "string"){
if(func1(data10) < 1){
const err30 = {instancePath:instancePath+"/categories/" + i1+"/id",schemaPath:"#/properties/categories/items/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
else {
const err31 = {instancePath:instancePath+"/categories/" + i1+"/id",schemaPath:"#/properties/categories/items/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
if(data9.label !== undefined){
let data11 = data9.label;
if(typeof data11 === "string"){
if(func1(data11) < 1){
const err32 = {instancePath:instancePath+"/categories/" + i1+"/label",schemaPath:"#/properties/categories/items/properties/label/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
else {
const err33 = {instancePath:instancePath+"/categories/" + i1+"/label",schemaPath:"#/properties/categories/items/properties/label/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
if(data9.evidence !== undefined){
let data12 = data9.evidence;
if(Array.isArray(data12)){
if(data12.length < 1){
const err34 = {instancePath:instancePath+"/categories/" + i1+"/evidence",schemaPath:"#/$defs/decisionEvidence/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
const len2 = data12.length;
for(let i2=0; i2<len2; i2++){
let data13 = data12[i2];
if(data13 && typeof data13 == "object" && !Array.isArray(data13)){
if(data13.nodeId === undefined){
const err35 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2,schemaPath:"#/$defs/decisionEvidence/items/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
if(data13.artifactId === undefined){
const err36 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2,schemaPath:"#/$defs/decisionEvidence/items/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
if(data13.nodeId !== undefined){
let data14 = data13.nodeId;
if(typeof data14 === "string"){
if(func1(data14) < 1){
const err37 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2+"/nodeId",schemaPath:"#/$defs/decisionEvidence/items/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
else {
const err38 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2+"/nodeId",schemaPath:"#/$defs/decisionEvidence/items/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
if(data13.artifactId !== undefined){
let data15 = data13.artifactId;
if(typeof data15 === "string"){
if(func1(data15) < 1){
const err39 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2+"/artifactId",schemaPath:"#/$defs/decisionEvidence/items/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
else {
const err40 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2+"/artifactId",schemaPath:"#/$defs/decisionEvidence/items/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
}
if(data13.label !== undefined){
if(typeof data13.label !== "string"){
const err41 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2+"/label",schemaPath:"#/$defs/decisionEvidence/items/properties/label/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
}
else {
const err42 = {instancePath:instancePath+"/categories/" + i1+"/evidence/" + i2,schemaPath:"#/$defs/decisionEvidence/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
}
else {
const err43 = {instancePath:instancePath+"/categories/" + i1+"/evidence",schemaPath:"#/$defs/decisionEvidence/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
if(data9.quality !== undefined){
let data17 = data9.quality;
if(!(((data17 === "good") || (data17 === "bad")) || (data17 === "undetermined"))){
const err44 = {instancePath:instancePath+"/categories/" + i1+"/quality",schemaPath:"#/properties/categories/items/properties/quality/enum",keyword:"enum",params:{allowedValues: schema33.properties.categories.items.properties.quality.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
}
else {
const err45 = {instancePath:instancePath+"/categories/" + i1,schemaPath:"#/properties/categories/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
}
else {
const err46 = {instancePath:instancePath+"/categories",schemaPath:"#/properties/categories/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
if(data.metrics !== undefined){
let data18 = data.metrics;
if(Array.isArray(data18)){
if(data18.length < 1){
const err47 = {instancePath:instancePath+"/metrics",schemaPath:"#/properties/metrics/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
const len3 = data18.length;
for(let i3=0; i3<len3; i3++){
if(!(validate22(data18[i3], {instancePath:instancePath+"/metrics/" + i3,parentData:data18,parentDataProperty:i3,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate22.errors : vErrors.concat(validate22.errors);
errors = vErrors.length;
}
}
}
else {
const err48 = {instancePath:instancePath+"/metrics",schemaPath:"#/properties/metrics/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
}
if(data.rules !== undefined){
let data20 = data.rules;
if(Array.isArray(data20)){
if(data20.length < 1){
const err49 = {instancePath:instancePath+"/rules",schemaPath:"#/properties/rules/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
const len4 = data20.length;
for(let i4=0; i4<len4; i4++){
let data21 = data20[i4];
if(data21 && typeof data21 == "object" && !Array.isArray(data21)){
if(data21.id === undefined){
const err50 = {instancePath:instancePath+"/rules/" + i4,schemaPath:"#/properties/rules/items/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
if(data21.categoryId === undefined){
const err51 = {instancePath:instancePath+"/rules/" + i4,schemaPath:"#/properties/rules/items/required",keyword:"required",params:{missingProperty: "categoryId"},message:"must have required property '"+"categoryId"+"'"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
if(data21.when === undefined){
const err52 = {instancePath:instancePath+"/rules/" + i4,schemaPath:"#/properties/rules/items/required",keyword:"required",params:{missingProperty: "when"},message:"must have required property '"+"when"+"'"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
if(data21.id !== undefined){
let data22 = data21.id;
if(typeof data22 === "string"){
if(func1(data22) < 1){
const err53 = {instancePath:instancePath+"/rules/" + i4+"/id",schemaPath:"#/properties/rules/items/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
else {
const err54 = {instancePath:instancePath+"/rules/" + i4+"/id",schemaPath:"#/properties/rules/items/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
}
if(data21.categoryId !== undefined){
let data23 = data21.categoryId;
if(typeof data23 === "string"){
if(func1(data23) < 1){
const err55 = {instancePath:instancePath+"/rules/" + i4+"/categoryId",schemaPath:"#/properties/rules/items/properties/categoryId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
}
else {
const err56 = {instancePath:instancePath+"/rules/" + i4+"/categoryId",schemaPath:"#/properties/rules/items/properties/categoryId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
}
if(data21.label !== undefined){
if(typeof data21.label !== "string"){
const err57 = {instancePath:instancePath+"/rules/" + i4+"/label",schemaPath:"#/properties/rules/items/properties/label/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
}
if(data21.evidence !== undefined){
let data25 = data21.evidence;
if(Array.isArray(data25)){
if(data25.length < 1){
const err58 = {instancePath:instancePath+"/rules/" + i4+"/evidence",schemaPath:"#/$defs/decisionEvidence/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
const len5 = data25.length;
for(let i5=0; i5<len5; i5++){
let data26 = data25[i5];
if(data26 && typeof data26 == "object" && !Array.isArray(data26)){
if(data26.nodeId === undefined){
const err59 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5,schemaPath:"#/$defs/decisionEvidence/items/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
if(data26.artifactId === undefined){
const err60 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5,schemaPath:"#/$defs/decisionEvidence/items/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
if(data26.nodeId !== undefined){
let data27 = data26.nodeId;
if(typeof data27 === "string"){
if(func1(data27) < 1){
const err61 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5+"/nodeId",schemaPath:"#/$defs/decisionEvidence/items/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
}
else {
const err62 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5+"/nodeId",schemaPath:"#/$defs/decisionEvidence/items/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
}
if(data26.artifactId !== undefined){
let data28 = data26.artifactId;
if(typeof data28 === "string"){
if(func1(data28) < 1){
const err63 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5+"/artifactId",schemaPath:"#/$defs/decisionEvidence/items/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
}
else {
const err64 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5+"/artifactId",schemaPath:"#/$defs/decisionEvidence/items/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
}
}
if(data26.label !== undefined){
if(typeof data26.label !== "string"){
const err65 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5+"/label",schemaPath:"#/$defs/decisionEvidence/items/properties/label/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
}
}
else {
const err66 = {instancePath:instancePath+"/rules/" + i4+"/evidence/" + i5,schemaPath:"#/$defs/decisionEvidence/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
}
}
else {
const err67 = {instancePath:instancePath+"/rules/" + i4+"/evidence",schemaPath:"#/$defs/decisionEvidence/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
}
if(data21.defectLabels !== undefined){
let data30 = data21.defectLabels;
if(Array.isArray(data30)){
const len6 = data30.length;
for(let i6=0; i6<len6; i6++){
let data31 = data30[i6];
if(typeof data31 === "string"){
if(func1(data31) < 1){
const err68 = {instancePath:instancePath+"/rules/" + i4+"/defectLabels/" + i6,schemaPath:"#/properties/rules/items/properties/defectLabels/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
}
else {
const err69 = {instancePath:instancePath+"/rules/" + i4+"/defectLabels/" + i6,schemaPath:"#/properties/rules/items/properties/defectLabels/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
}
}
else {
const err70 = {instancePath:instancePath+"/rules/" + i4+"/defectLabels",schemaPath:"#/properties/rules/items/properties/defectLabels/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err70];
}
else {
vErrors.push(err70);
}
errors++;
}
}
if(data21.when !== undefined){
if(!(validate24(data21.when, {instancePath:instancePath+"/rules/" + i4+"/when",parentData:data21,parentDataProperty:"when",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate24.errors : vErrors.concat(validate24.errors);
errors = vErrors.length;
}
}
}
else {
const err71 = {instancePath:instancePath+"/rules/" + i4,schemaPath:"#/properties/rules/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err71];
}
else {
vErrors.push(err71);
}
errors++;
}
}
}
else {
const err72 = {instancePath:instancePath+"/rules",schemaPath:"#/properties/rules/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err72];
}
else {
vErrors.push(err72);
}
errors++;
}
}
if(data.coverage !== undefined){
let data33 = data.coverage;
if(data33 && typeof data33 == "object" && !Array.isArray(data33)){
if(data33.policy === undefined){
const err73 = {instancePath:instancePath+"/coverage",schemaPath:"#/properties/coverage/required",keyword:"required",params:{missingProperty: "policy"},message:"must have required property '"+"policy"+"'"};
if(vErrors === null){
vErrors = [err73];
}
else {
vErrors.push(err73);
}
errors++;
}
if(data33.policy !== undefined){
let data34 = data33.policy;
if(!((data34 === "exhaustive") || (data34 === "fallback"))){
const err74 = {instancePath:instancePath+"/coverage/policy",schemaPath:"#/properties/coverage/properties/policy/enum",keyword:"enum",params:{allowedValues: schema33.properties.coverage.properties.policy.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err74];
}
else {
vErrors.push(err74);
}
errors++;
}
}
if(data33.fallbackCategoryId !== undefined){
let data35 = data33.fallbackCategoryId;
if(typeof data35 === "string"){
if(func1(data35) < 1){
const err75 = {instancePath:instancePath+"/coverage/fallbackCategoryId",schemaPath:"#/properties/coverage/properties/fallbackCategoryId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err75];
}
else {
vErrors.push(err75);
}
errors++;
}
}
else {
const err76 = {instancePath:instancePath+"/coverage/fallbackCategoryId",schemaPath:"#/properties/coverage/properties/fallbackCategoryId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err76];
}
else {
vErrors.push(err76);
}
errors++;
}
}
}
else {
const err77 = {instancePath:instancePath+"/coverage",schemaPath:"#/properties/coverage/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err77];
}
else {
vErrors.push(err77);
}
errors++;
}
}
if(data.missing !== undefined){
let data36 = data.missing;
if(data36 && typeof data36 == "object" && !Array.isArray(data36)){
if(data36.NOT_FOUND === undefined){
const err78 = {instancePath:instancePath+"/missing",schemaPath:"#/properties/missing/required",keyword:"required",params:{missingProperty: "NOT_FOUND"},message:"must have required property '"+"NOT_FOUND"+"'"};
if(vErrors === null){
vErrors = [err78];
}
else {
vErrors.push(err78);
}
errors++;
}
if(data36.MISSING === undefined){
const err79 = {instancePath:instancePath+"/missing",schemaPath:"#/properties/missing/required",keyword:"required",params:{missingProperty: "MISSING"},message:"must have required property '"+"MISSING"+"'"};
if(vErrors === null){
vErrors = [err79];
}
else {
vErrors.push(err79);
}
errors++;
}
if(data36.SKIPPED === undefined){
const err80 = {instancePath:instancePath+"/missing",schemaPath:"#/properties/missing/required",keyword:"required",params:{missingProperty: "SKIPPED"},message:"must have required property '"+"SKIPPED"+"'"};
if(vErrors === null){
vErrors = [err80];
}
else {
vErrors.push(err80);
}
errors++;
}
if(data36.NOT_FOUND !== undefined){
let data37 = data36.NOT_FOUND;
if(typeof data37 === "string"){
if(func1(data37) < 1){
const err81 = {instancePath:instancePath+"/missing/NOT_FOUND",schemaPath:"#/properties/missing/properties/NOT_FOUND/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err81];
}
else {
vErrors.push(err81);
}
errors++;
}
}
else {
const err82 = {instancePath:instancePath+"/missing/NOT_FOUND",schemaPath:"#/properties/missing/properties/NOT_FOUND/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err82];
}
else {
vErrors.push(err82);
}
errors++;
}
}
if(data36.MISSING !== undefined){
let data38 = data36.MISSING;
if(typeof data38 === "string"){
if(func1(data38) < 1){
const err83 = {instancePath:instancePath+"/missing/MISSING",schemaPath:"#/properties/missing/properties/MISSING/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err83];
}
else {
vErrors.push(err83);
}
errors++;
}
}
else {
const err84 = {instancePath:instancePath+"/missing/MISSING",schemaPath:"#/properties/missing/properties/MISSING/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err84];
}
else {
vErrors.push(err84);
}
errors++;
}
}
if(data36.SKIPPED !== undefined){
let data39 = data36.SKIPPED;
if(typeof data39 === "string"){
if(func1(data39) < 1){
const err85 = {instancePath:instancePath+"/missing/SKIPPED",schemaPath:"#/properties/missing/properties/SKIPPED/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err85];
}
else {
vErrors.push(err85);
}
errors++;
}
}
else {
const err86 = {instancePath:instancePath+"/missing/SKIPPED",schemaPath:"#/properties/missing/properties/SKIPPED/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err86];
}
else {
vErrors.push(err86);
}
errors++;
}
}
}
else {
const err87 = {instancePath:instancePath+"/missing",schemaPath:"#/properties/missing/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err87];
}
else {
vErrors.push(err87);
}
errors++;
}
}
if(data.conflicts !== undefined){
let data40 = data.conflicts;
if(data40 && typeof data40 == "object" && !Array.isArray(data40)){
if(data40.mode === undefined){
const err88 = {instancePath:instancePath+"/conflicts",schemaPath:"#/properties/conflicts/required",keyword:"required",params:{missingProperty: "mode"},message:"must have required property '"+"mode"+"'"};
if(vErrors === null){
vErrors = [err88];
}
else {
vErrors.push(err88);
}
errors++;
}
if(data40.mode !== undefined){
let data41 = data40.mode;
if(!((data41 === "priority") || (data41 === "multilabel"))){
const err89 = {instancePath:instancePath+"/conflicts/mode",schemaPath:"#/properties/conflicts/properties/mode/enum",keyword:"enum",params:{allowedValues: schema33.properties.conflicts.properties.mode.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err89];
}
else {
vErrors.push(err89);
}
errors++;
}
}
if(data40.priority !== undefined){
let data42 = data40.priority;
if(Array.isArray(data42)){
const len7 = data42.length;
for(let i7=0; i7<len7; i7++){
let data43 = data42[i7];
if(typeof data43 === "string"){
if(func1(data43) < 1){
const err90 = {instancePath:instancePath+"/conflicts/priority/" + i7,schemaPath:"#/properties/conflicts/properties/priority/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err90];
}
else {
vErrors.push(err90);
}
errors++;
}
}
else {
const err91 = {instancePath:instancePath+"/conflicts/priority/" + i7,schemaPath:"#/properties/conflicts/properties/priority/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err91];
}
else {
vErrors.push(err91);
}
errors++;
}
}
}
else {
const err92 = {instancePath:instancePath+"/conflicts/priority",schemaPath:"#/properties/conflicts/properties/priority/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err92];
}
else {
vErrors.push(err92);
}
errors++;
}
}
}
else {
const err93 = {instancePath:instancePath+"/conflicts",schemaPath:"#/properties/conflicts/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err93];
}
else {
vErrors.push(err93);
}
errors++;
}
}
if(data.aggregation !== undefined){
let data44 = data.aggregation;
if(data44 && typeof data44 == "object" && !Array.isArray(data44)){
if(data44.mode === undefined){
const err94 = {instancePath:instancePath+"/aggregation",schemaPath:"#/properties/aggregation/required",keyword:"required",params:{missingProperty: "mode"},message:"must have required property '"+"mode"+"'"};
if(vErrors === null){
vErrors = [err94];
}
else {
vErrors.push(err94);
}
errors++;
}
if(data44.mode !== undefined){
let data45 = data44.mode;
if(!((data45 === "all-good") || (data45 === "priority"))){
const err95 = {instancePath:instancePath+"/aggregation/mode",schemaPath:"#/properties/aggregation/properties/mode/enum",keyword:"enum",params:{allowedValues: schema33.properties.aggregation.properties.mode.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err95];
}
else {
vErrors.push(err95);
}
errors++;
}
}
if(data44.priority !== undefined){
let data46 = data44.priority;
if(Array.isArray(data46)){
const len8 = data46.length;
for(let i8=0; i8<len8; i8++){
let data47 = data46[i8];
if(typeof data47 === "string"){
if(func1(data47) < 1){
const err96 = {instancePath:instancePath+"/aggregation/priority/" + i8,schemaPath:"#/properties/aggregation/properties/priority/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err96];
}
else {
vErrors.push(err96);
}
errors++;
}
}
else {
const err97 = {instancePath:instancePath+"/aggregation/priority/" + i8,schemaPath:"#/properties/aggregation/properties/priority/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err97];
}
else {
vErrors.push(err97);
}
errors++;
}
}
}
else {
const err98 = {instancePath:instancePath+"/aggregation/priority",schemaPath:"#/properties/aggregation/properties/priority/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err98];
}
else {
vErrors.push(err98);
}
errors++;
}
}
}
else {
const err99 = {instancePath:instancePath+"/aggregation",schemaPath:"#/properties/aggregation/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err99];
}
else {
vErrors.push(err99);
}
errors++;
}
}
if(data.fault !== undefined){
let data48 = data.fault;
if(data48 && typeof data48 == "object" && !Array.isArray(data48)){
if(data48.exit === undefined){
const err100 = {instancePath:instancePath+"/fault",schemaPath:"#/properties/fault/required",keyword:"required",params:{missingProperty: "exit"},message:"must have required property '"+"exit"+"'"};
if(vErrors === null){
vErrors = [err100];
}
else {
vErrors.push(err100);
}
errors++;
}
if(data48.exit !== undefined){
if("FAULT" !== data48.exit){
const err101 = {instancePath:instancePath+"/fault/exit",schemaPath:"#/properties/fault/properties/exit/const",keyword:"const",params:{allowedValue: "FAULT"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err101];
}
else {
vErrors.push(err101);
}
errors++;
}
}
}
else {
const err102 = {instancePath:instancePath+"/fault",schemaPath:"#/properties/fault/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err102];
}
else {
vErrors.push(err102);
}
errors++;
}
}
}
else {
const err103 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err103];
}
else {
vErrors.push(err103);
}
errors++;
}
validate21.errors = vErrors;
return errors === 0;
}
validate21.evaluated = {"props":{"schema":true,"id":true,"provenance":true,"categories":true,"metrics":true,"rules":true,"coverage":true,"missing":true,"conflicts":true,"aggregation":true,"fault":true},"dynamicProps":false,"dynamicItems":false};

const schema41 = {"type":"object","required":["id","expected_outputs"],"anyOf":[{"required":["code"]},{"required":["nativePlan"]}],"properties":{"id":{"type":"string","minLength":1},"title":{"type":"string"},"parentId":{"type":"string","minLength":1,"description":"At most three engineering node levels; graph container and internal operators do not add levels. Parent purpose validity aggregates descendants, and the parent own execution record remains separate and immutable."},"code":{"type":"string","minLength":1,"description":"Optional arbitrary runnable Python. Use this only when the node has no nativePlan."},"nativePlan":{"type":"object","required":["backend","plan"],"properties":{"backend":{"const":"rust-native"},"plan":{"type":"object","required":["nodes"],"properties":{"nodes":{"type":"array","minItems":1,"items":{"type":"object","required":["op"],"properties":{"op":{"type":"string","minLength":1},"params":{"type":"object"}}}}}}},"description":"Typed Rust execution plan. Its backend is explicit and is preferred over Python."},"executionBackend":{"enum":["rust-native","python-extension"],"description":"Resolved backend recorded for audit; nativePlan is required for rust-native."},"parameters":{"type":"object"},"expected_outputs":{"type":"array","minItems":1,"maxItems":48,"items":{"type":"object","required":["id","type"],"properties":{"id":{"type":"string","minLength":1,"pattern":"^[A-Za-z0-9_.-]{1,120}$"},"type":{"enum":["image","evidence","file"]},"dataContract":{"title":"AgentCV node data contract","description":"Explicit port meaning. Exact kind, frame and units must agree across an edge; no implicit conversion. Geometry JSON repeats coordinates; measurements contain value/unit; homography contains matrix/from/to. Contracts do not prove algorithm accuracy.","anyOf":[{"type":"object","properties":{"kind":{"enum":["image","mask"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["points","contours","roi"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"homography"},"from":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false},"to":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","from","to"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"measurement"},"unit":{"type":"string","minLength":1}},"required":["kind","unit"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"classification"},"categories":{"type":"array","items":{"type":"string","minLength":1},"minItems":1,"uniqueItems":true}},"required":["kind","categories"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["json","file"]}},"required":["kind"],"additionalProperties":false}]},"role":{"enum":["result","intermediate"]},"meaning":{"type":"object","required":["aboutIds","role"],"additionalProperties":false,"properties":{"aboutIds":{"type":"array","minItems":1,"maxItems":256,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":200}},"role":{"enum":["observation","estimate","measurement","context"]}}}}}},"inputs":{"type":"object","additionalProperties":{"type":"object","required":["nodeId","artifactId"],"properties":{"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1},"dataContract":{"title":"AgentCV node data contract","description":"Explicit port meaning. Exact kind, frame and units must agree across an edge; no implicit conversion. Geometry JSON repeats coordinates; measurements contain value/unit; homography contains matrix/from/to. Contracts do not prove algorithm accuracy.","anyOf":[{"type":"object","properties":{"kind":{"enum":["image","mask"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["points","contours","roi"]},"coordinates":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","coordinates"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"homography"},"from":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false},"to":{"type":"object","properties":{"frame":{"anyOf":[{"type":"object","properties":{"kind":{"const":"input"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"reference"},"slot":{"type":"string","minLength":1}},"required":["kind","slot"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"artifact"},"nodeId":{"type":"string","minLength":1},"artifactId":{"type":"string","minLength":1}},"required":["kind","nodeId","artifactId"],"additionalProperties":false}]},"unit":{"enum":["px","mm","m"]}},"required":["frame","unit"],"additionalProperties":false}},"required":["kind","from","to"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"measurement"},"unit":{"type":"string","minLength":1}},"required":["kind","unit"],"additionalProperties":false},{"type":"object","properties":{"kind":{"const":"classification"},"categories":{"type":"array","items":{"type":"string","minLength":1},"minItems":1,"uniqueItems":true}},"required":["kind","categories"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["json","file"]}},"required":["kind"],"additionalProperties":false}]},"meaning":{"type":"object","required":["aboutIds","role"],"additionalProperties":false,"properties":{"aboutIds":{"type":"array","minItems":1,"maxItems":256,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":200}},"role":{"enum":["observation","estimate","measurement","context"]}}}}},"description":"Each slot needs a matching graph edge and actual declared upstream artifact. Python receives upstream[slot].artifact.data or upstream[slot].image."},"when":{"type":"object","required":["nodeId","status"],"properties":{"nodeId":{"type":"string","minLength":1},"status":{"enum":["VALID","NOT_FOUND","FAULT","COMPLETED"]}}},"prerequisites":{"type":"object","properties":{"anyOf":{"type":"array","items":{"type":"string","minLength":1}}}},"documentation":{"type":"string","maxLength":64000,"description":"自由 Markdown 节点文章：从检测实体、缺陷或关系的本质出发，把特征定位、身份依据、数值量测与实际判定讲清楚。按需配可追溯实测图及自包含 HTML/SVG 原理图解，区分实测、推估与示意；无固定栏目，不虚构试验。"},"justification":{"$ref":"#/$defs/justification"},"aboutIds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"executionScope":{"enum":["frame","per-instance","frame-reduce"],"description":"Recommended three-stage multi-workpiece execution scope: frame (1x full-frame preprocessing/discovery), per-instance (ForEach fan-out over 0..N independent WorkpieceInstance items with host-enforced fault isolation), or frame-reduce (frame-level aggregation/overlay/output)."},"forEach":{"type":"object","required":["fromSlot","itemsPath"],"additionalProperties":false,"properties":{"fromSlot":{"type":"string","minLength":1},"itemsPath":{"type":"string","minLength":1},"idField":{"type":"string","minLength":1},"conditionField":{"type":"string","minLength":1},"isolateFailures":{"type":"boolean"},"skipNonEvaluable":{"type":"boolean"}},"description":"Declarative instance-level ForEach fan-out binding. Recommended for multi-workpiece pipelines so downstream nodes implement pure single-workpiece logic with in-process host-enforced per-instance fault isolation (for_each_instance) and explicit loop rendering on the flowchart."},"disabled":{"type":"boolean","description":"When true, masks this operator node during testing (displayed gray in the flowchart and skipped with reason NODE_DISABLED) while keeping its declared metrics, rules, and category exits in the scheme."}}};
const schema42 = {"type":"object","description":"Optional legacy explanation and explicit references. New prose uses documentation."};
const pattern5 = new RegExp("^[A-Za-z0-9_.-]{1,120}$", "u");

function validate27(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate27.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs1 = errors;
let valid0 = false;
const _errs2 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.code === undefined){
const err0 = {instancePath,schemaPath:"#/anyOf/0/required",keyword:"required",params:{missingProperty: "code"},message:"must have required property '"+"code"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
const _errs3 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.nativePlan === undefined){
const err1 = {instancePath,schemaPath:"#/anyOf/1/required",keyword:"required",params:{missingProperty: "nativePlan"},message:"must have required property '"+"nativePlan"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
var _valid0 = _errs3 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const err2 = {instancePath,schemaPath:"#/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
else {
errors = _errs1;
if(vErrors !== null){
if(_errs1){
vErrors.length = _errs1;
}
else {
vErrors = null;
}
}
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.id === undefined){
const err3 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if(data.expected_outputs === undefined){
const err4 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "expected_outputs"},message:"must have required property '"+"expected_outputs"+"'"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(data.id !== undefined){
let data0 = data.id;
if(typeof data0 === "string"){
if(func1(data0) < 1){
const err5 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.title !== undefined){
if(typeof data.title !== "string"){
const err7 = {instancePath:instancePath+"/title",schemaPath:"#/properties/title/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.parentId !== undefined){
let data2 = data.parentId;
if(typeof data2 === "string"){
if(func1(data2) < 1){
const err8 = {instancePath:instancePath+"/parentId",schemaPath:"#/properties/parentId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/parentId",schemaPath:"#/properties/parentId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data.code !== undefined){
let data3 = data.code;
if(typeof data3 === "string"){
if(func1(data3) < 1){
const err10 = {instancePath:instancePath+"/code",schemaPath:"#/properties/code/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
else {
const err11 = {instancePath:instancePath+"/code",schemaPath:"#/properties/code/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data.nativePlan !== undefined){
let data4 = data.nativePlan;
if(data4 && typeof data4 == "object" && !Array.isArray(data4)){
if(data4.backend === undefined){
const err12 = {instancePath:instancePath+"/nativePlan",schemaPath:"#/properties/nativePlan/required",keyword:"required",params:{missingProperty: "backend"},message:"must have required property '"+"backend"+"'"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
if(data4.plan === undefined){
const err13 = {instancePath:instancePath+"/nativePlan",schemaPath:"#/properties/nativePlan/required",keyword:"required",params:{missingProperty: "plan"},message:"must have required property '"+"plan"+"'"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
if(data4.backend !== undefined){
if("rust-native" !== data4.backend){
const err14 = {instancePath:instancePath+"/nativePlan/backend",schemaPath:"#/properties/nativePlan/properties/backend/const",keyword:"const",params:{allowedValue: "rust-native"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
if(data4.plan !== undefined){
let data6 = data4.plan;
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
if(data6.nodes === undefined){
const err15 = {instancePath:instancePath+"/nativePlan/plan",schemaPath:"#/properties/nativePlan/properties/plan/required",keyword:"required",params:{missingProperty: "nodes"},message:"must have required property '"+"nodes"+"'"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(data6.nodes !== undefined){
let data7 = data6.nodes;
if(Array.isArray(data7)){
if(data7.length < 1){
const err16 = {instancePath:instancePath+"/nativePlan/plan/nodes",schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
const len0 = data7.length;
for(let i0=0; i0<len0; i0++){
let data8 = data7[i0];
if(data8 && typeof data8 == "object" && !Array.isArray(data8)){
if(data8.op === undefined){
const err17 = {instancePath:instancePath+"/nativePlan/plan/nodes/" + i0,schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/items/required",keyword:"required",params:{missingProperty: "op"},message:"must have required property '"+"op"+"'"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
if(data8.op !== undefined){
let data9 = data8.op;
if(typeof data9 === "string"){
if(func1(data9) < 1){
const err18 = {instancePath:instancePath+"/nativePlan/plan/nodes/" + i0+"/op",schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/items/properties/op/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/nativePlan/plan/nodes/" + i0+"/op",schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/items/properties/op/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data8.params !== undefined){
let data10 = data8.params;
if(!(data10 && typeof data10 == "object" && !Array.isArray(data10))){
const err20 = {instancePath:instancePath+"/nativePlan/plan/nodes/" + i0+"/params",schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/items/properties/params/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
}
else {
const err21 = {instancePath:instancePath+"/nativePlan/plan/nodes/" + i0,schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
}
else {
const err22 = {instancePath:instancePath+"/nativePlan/plan/nodes",schemaPath:"#/properties/nativePlan/properties/plan/properties/nodes/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
}
else {
const err23 = {instancePath:instancePath+"/nativePlan/plan",schemaPath:"#/properties/nativePlan/properties/plan/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
}
else {
const err24 = {instancePath:instancePath+"/nativePlan",schemaPath:"#/properties/nativePlan/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
if(data.executionBackend !== undefined){
let data11 = data.executionBackend;
if(!((data11 === "rust-native") || (data11 === "python-extension"))){
const err25 = {instancePath:instancePath+"/executionBackend",schemaPath:"#/properties/executionBackend/enum",keyword:"enum",params:{allowedValues: schema41.properties.executionBackend.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data.parameters !== undefined){
let data12 = data.parameters;
if(!(data12 && typeof data12 == "object" && !Array.isArray(data12))){
const err26 = {instancePath:instancePath+"/parameters",schemaPath:"#/properties/parameters/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
if(data.expected_outputs !== undefined){
let data13 = data.expected_outputs;
if(Array.isArray(data13)){
if(data13.length > 48){
const err27 = {instancePath:instancePath+"/expected_outputs",schemaPath:"#/properties/expected_outputs/maxItems",keyword:"maxItems",params:{limit: 48},message:"must NOT have more than 48 items"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
if(data13.length < 1){
const err28 = {instancePath:instancePath+"/expected_outputs",schemaPath:"#/properties/expected_outputs/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
const len1 = data13.length;
for(let i1=0; i1<len1; i1++){
let data14 = data13[i1];
if(data14 && typeof data14 == "object" && !Array.isArray(data14)){
if(data14.id === undefined){
const err29 = {instancePath:instancePath+"/expected_outputs/" + i1,schemaPath:"#/properties/expected_outputs/items/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
if(data14.type === undefined){
const err30 = {instancePath:instancePath+"/expected_outputs/" + i1,schemaPath:"#/properties/expected_outputs/items/required",keyword:"required",params:{missingProperty: "type"},message:"must have required property '"+"type"+"'"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
if(data14.id !== undefined){
let data15 = data14.id;
if(typeof data15 === "string"){
if(func1(data15) < 1){
const err31 = {instancePath:instancePath+"/expected_outputs/" + i1+"/id",schemaPath:"#/properties/expected_outputs/items/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
if(!pattern5.test(data15)){
const err32 = {instancePath:instancePath+"/expected_outputs/" + i1+"/id",schemaPath:"#/properties/expected_outputs/items/properties/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9_.-]{1,120}$"},message:"must match pattern \""+"^[A-Za-z0-9_.-]{1,120}$"+"\""};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
else {
const err33 = {instancePath:instancePath+"/expected_outputs/" + i1+"/id",schemaPath:"#/properties/expected_outputs/items/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
if(data14.type !== undefined){
let data16 = data14.type;
if(!(((data16 === "image") || (data16 === "evidence")) || (data16 === "file"))){
const err34 = {instancePath:instancePath+"/expected_outputs/" + i1+"/type",schemaPath:"#/properties/expected_outputs/items/properties/type/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.type.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
if(data14.dataContract !== undefined){
let data17 = data14.dataContract;
const _errs36 = errors;
let valid10 = false;
const _errs37 = errors;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.kind === undefined){
const err35 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
if(data17.coordinates === undefined){
const err36 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/required",keyword:"required",params:{missingProperty: "coordinates"},message:"must have required property '"+"coordinates"+"'"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
for(const key0 in data17){
if(!((key0 === "kind") || (key0 === "coordinates"))){
const err37 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
if(data17.kind !== undefined){
let data18 = data17.kind;
if(!((data18 === "image") || (data18 === "mask"))){
const err38 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/kind/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[0].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
if(data17.coordinates !== undefined){
let data19 = data17.coordinates;
if(data19 && typeof data19 == "object" && !Array.isArray(data19)){
if(data19.frame === undefined){
const err39 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
if(data19.unit === undefined){
const err40 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
for(const key1 in data19){
if(!((key1 === "frame") || (key1 === "unit"))){
const err41 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
if(data19.frame !== undefined){
let data20 = data19.frame;
const _errs45 = errors;
let valid13 = false;
const _errs46 = errors;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if(data20.kind === undefined){
const err42 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
if(data20.slot === undefined){
const err43 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
for(const key2 in data20){
if(!((key2 === "kind") || (key2 === "slot"))){
const err44 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
if(data20.kind !== undefined){
if("input" !== data20.kind){
const err45 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
if(data20.slot !== undefined){
let data22 = data20.slot;
if(typeof data22 === "string"){
if(func1(data22) < 1){
const err46 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
else {
const err47 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
}
}
else {
const err48 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
var _valid2 = _errs46 === errors;
valid13 = valid13 || _valid2;
if(_valid2){
var props0 = true;
}
const _errs52 = errors;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if(data20.kind === undefined){
const err49 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
if(data20.slot === undefined){
const err50 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
for(const key3 in data20){
if(!((key3 === "kind") || (key3 === "slot"))){
const err51 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
}
if(data20.kind !== undefined){
if("reference" !== data20.kind){
const err52 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
}
if(data20.slot !== undefined){
let data24 = data20.slot;
if(typeof data24 === "string"){
if(func1(data24) < 1){
const err53 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
else {
const err54 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
}
}
else {
const err55 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
var _valid2 = _errs52 === errors;
valid13 = valid13 || _valid2;
if(_valid2){
if(props0 !== true){
props0 = true;
}
}
const _errs58 = errors;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if(data20.kind === undefined){
const err56 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
if(data20.nodeId === undefined){
const err57 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
if(data20.artifactId === undefined){
const err58 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
for(const key4 in data20){
if(!(((key4 === "kind") || (key4 === "nodeId")) || (key4 === "artifactId"))){
const err59 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key4},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
}
if(data20.kind !== undefined){
if("artifact" !== data20.kind){
const err60 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
}
if(data20.nodeId !== undefined){
let data26 = data20.nodeId;
if(typeof data26 === "string"){
if(func1(data26) < 1){
const err61 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
}
else {
const err62 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
}
if(data20.artifactId !== undefined){
let data27 = data20.artifactId;
if(typeof data27 === "string"){
if(func1(data27) < 1){
const err63 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
}
else {
const err64 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
}
}
}
else {
const err65 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
var _valid2 = _errs58 === errors;
valid13 = valid13 || _valid2;
if(_valid2){
if(props0 !== true){
props0 = true;
}
}
if(!valid13){
const err66 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
else {
errors = _errs45;
if(vErrors !== null){
if(_errs45){
vErrors.length = _errs45;
}
else {
vErrors = null;
}
}
}
}
if(data19.unit !== undefined){
let data28 = data19.unit;
if(!(((data28 === "px") || (data28 === "mm")) || (data28 === "m"))){
const err67 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/unit",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[0].properties.coordinates.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
}
}
else {
const err68 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/properties/coordinates/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
}
}
else {
const err69 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
var _valid1 = _errs37 === errors;
valid10 = valid10 || _valid1;
if(_valid1){
var props1 = true;
}
const _errs67 = errors;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.kind === undefined){
const err70 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err70];
}
else {
vErrors.push(err70);
}
errors++;
}
if(data17.coordinates === undefined){
const err71 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/required",keyword:"required",params:{missingProperty: "coordinates"},message:"must have required property '"+"coordinates"+"'"};
if(vErrors === null){
vErrors = [err71];
}
else {
vErrors.push(err71);
}
errors++;
}
for(const key5 in data17){
if(!((key5 === "kind") || (key5 === "coordinates"))){
const err72 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key5},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err72];
}
else {
vErrors.push(err72);
}
errors++;
}
}
if(data17.kind !== undefined){
let data29 = data17.kind;
if(!(((data29 === "points") || (data29 === "contours")) || (data29 === "roi"))){
const err73 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/kind/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[1].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err73];
}
else {
vErrors.push(err73);
}
errors++;
}
}
if(data17.coordinates !== undefined){
let data30 = data17.coordinates;
if(data30 && typeof data30 == "object" && !Array.isArray(data30)){
if(data30.frame === undefined){
const err74 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err74];
}
else {
vErrors.push(err74);
}
errors++;
}
if(data30.unit === undefined){
const err75 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err75];
}
else {
vErrors.push(err75);
}
errors++;
}
for(const key6 in data30){
if(!((key6 === "frame") || (key6 === "unit"))){
const err76 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key6},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err76];
}
else {
vErrors.push(err76);
}
errors++;
}
}
if(data30.frame !== undefined){
let data31 = data30.frame;
const _errs75 = errors;
let valid19 = false;
const _errs76 = errors;
if(data31 && typeof data31 == "object" && !Array.isArray(data31)){
if(data31.kind === undefined){
const err77 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err77];
}
else {
vErrors.push(err77);
}
errors++;
}
if(data31.slot === undefined){
const err78 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err78];
}
else {
vErrors.push(err78);
}
errors++;
}
for(const key7 in data31){
if(!((key7 === "kind") || (key7 === "slot"))){
const err79 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key7},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err79];
}
else {
vErrors.push(err79);
}
errors++;
}
}
if(data31.kind !== undefined){
if("input" !== data31.kind){
const err80 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err80];
}
else {
vErrors.push(err80);
}
errors++;
}
}
if(data31.slot !== undefined){
let data33 = data31.slot;
if(typeof data33 === "string"){
if(func1(data33) < 1){
const err81 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err81];
}
else {
vErrors.push(err81);
}
errors++;
}
}
else {
const err82 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err82];
}
else {
vErrors.push(err82);
}
errors++;
}
}
}
else {
const err83 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err83];
}
else {
vErrors.push(err83);
}
errors++;
}
var _valid3 = _errs76 === errors;
valid19 = valid19 || _valid3;
if(_valid3){
var props2 = true;
}
const _errs82 = errors;
if(data31 && typeof data31 == "object" && !Array.isArray(data31)){
if(data31.kind === undefined){
const err84 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err84];
}
else {
vErrors.push(err84);
}
errors++;
}
if(data31.slot === undefined){
const err85 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err85];
}
else {
vErrors.push(err85);
}
errors++;
}
for(const key8 in data31){
if(!((key8 === "kind") || (key8 === "slot"))){
const err86 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key8},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err86];
}
else {
vErrors.push(err86);
}
errors++;
}
}
if(data31.kind !== undefined){
if("reference" !== data31.kind){
const err87 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err87];
}
else {
vErrors.push(err87);
}
errors++;
}
}
if(data31.slot !== undefined){
let data35 = data31.slot;
if(typeof data35 === "string"){
if(func1(data35) < 1){
const err88 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err88];
}
else {
vErrors.push(err88);
}
errors++;
}
}
else {
const err89 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err89];
}
else {
vErrors.push(err89);
}
errors++;
}
}
}
else {
const err90 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err90];
}
else {
vErrors.push(err90);
}
errors++;
}
var _valid3 = _errs82 === errors;
valid19 = valid19 || _valid3;
if(_valid3){
if(props2 !== true){
props2 = true;
}
}
const _errs88 = errors;
if(data31 && typeof data31 == "object" && !Array.isArray(data31)){
if(data31.kind === undefined){
const err91 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err91];
}
else {
vErrors.push(err91);
}
errors++;
}
if(data31.nodeId === undefined){
const err92 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err92];
}
else {
vErrors.push(err92);
}
errors++;
}
if(data31.artifactId === undefined){
const err93 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err93];
}
else {
vErrors.push(err93);
}
errors++;
}
for(const key9 in data31){
if(!(((key9 === "kind") || (key9 === "nodeId")) || (key9 === "artifactId"))){
const err94 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key9},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err94];
}
else {
vErrors.push(err94);
}
errors++;
}
}
if(data31.kind !== undefined){
if("artifact" !== data31.kind){
const err95 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err95];
}
else {
vErrors.push(err95);
}
errors++;
}
}
if(data31.nodeId !== undefined){
let data37 = data31.nodeId;
if(typeof data37 === "string"){
if(func1(data37) < 1){
const err96 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err96];
}
else {
vErrors.push(err96);
}
errors++;
}
}
else {
const err97 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err97];
}
else {
vErrors.push(err97);
}
errors++;
}
}
if(data31.artifactId !== undefined){
let data38 = data31.artifactId;
if(typeof data38 === "string"){
if(func1(data38) < 1){
const err98 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err98];
}
else {
vErrors.push(err98);
}
errors++;
}
}
else {
const err99 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err99];
}
else {
vErrors.push(err99);
}
errors++;
}
}
}
else {
const err100 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err100];
}
else {
vErrors.push(err100);
}
errors++;
}
var _valid3 = _errs88 === errors;
valid19 = valid19 || _valid3;
if(_valid3){
if(props2 !== true){
props2 = true;
}
}
if(!valid19){
const err101 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err101];
}
else {
vErrors.push(err101);
}
errors++;
}
else {
errors = _errs75;
if(vErrors !== null){
if(_errs75){
vErrors.length = _errs75;
}
else {
vErrors = null;
}
}
}
}
if(data30.unit !== undefined){
let data39 = data30.unit;
if(!(((data39 === "px") || (data39 === "mm")) || (data39 === "m"))){
const err102 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates/unit",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[1].properties.coordinates.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err102];
}
else {
vErrors.push(err102);
}
errors++;
}
}
}
else {
const err103 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/coordinates",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/properties/coordinates/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err103];
}
else {
vErrors.push(err103);
}
errors++;
}
}
}
else {
const err104 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err104];
}
else {
vErrors.push(err104);
}
errors++;
}
var _valid1 = _errs67 === errors;
valid10 = valid10 || _valid1;
if(_valid1){
if(props1 !== true){
props1 = true;
}
}
const _errs97 = errors;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.kind === undefined){
const err105 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err105];
}
else {
vErrors.push(err105);
}
errors++;
}
if(data17.from === undefined){
const err106 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/required",keyword:"required",params:{missingProperty: "from"},message:"must have required property '"+"from"+"'"};
if(vErrors === null){
vErrors = [err106];
}
else {
vErrors.push(err106);
}
errors++;
}
if(data17.to === undefined){
const err107 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/required",keyword:"required",params:{missingProperty: "to"},message:"must have required property '"+"to"+"'"};
if(vErrors === null){
vErrors = [err107];
}
else {
vErrors.push(err107);
}
errors++;
}
for(const key10 in data17){
if(!(((key10 === "kind") || (key10 === "from")) || (key10 === "to"))){
const err108 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key10},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err108];
}
else {
vErrors.push(err108);
}
errors++;
}
}
if(data17.kind !== undefined){
if("homography" !== data17.kind){
const err109 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "homography"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err109];
}
else {
vErrors.push(err109);
}
errors++;
}
}
if(data17.from !== undefined){
let data41 = data17.from;
if(data41 && typeof data41 == "object" && !Array.isArray(data41)){
if(data41.frame === undefined){
const err110 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err110];
}
else {
vErrors.push(err110);
}
errors++;
}
if(data41.unit === undefined){
const err111 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err111];
}
else {
vErrors.push(err111);
}
errors++;
}
for(const key11 in data41){
if(!((key11 === "frame") || (key11 === "unit"))){
const err112 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key11},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err112];
}
else {
vErrors.push(err112);
}
errors++;
}
}
if(data41.frame !== undefined){
let data42 = data41.frame;
const _errs105 = errors;
let valid25 = false;
const _errs106 = errors;
if(data42 && typeof data42 == "object" && !Array.isArray(data42)){
if(data42.kind === undefined){
const err113 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err113];
}
else {
vErrors.push(err113);
}
errors++;
}
if(data42.slot === undefined){
const err114 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err114];
}
else {
vErrors.push(err114);
}
errors++;
}
for(const key12 in data42){
if(!((key12 === "kind") || (key12 === "slot"))){
const err115 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key12},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err115];
}
else {
vErrors.push(err115);
}
errors++;
}
}
if(data42.kind !== undefined){
if("input" !== data42.kind){
const err116 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err116];
}
else {
vErrors.push(err116);
}
errors++;
}
}
if(data42.slot !== undefined){
let data44 = data42.slot;
if(typeof data44 === "string"){
if(func1(data44) < 1){
const err117 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err117];
}
else {
vErrors.push(err117);
}
errors++;
}
}
else {
const err118 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err118];
}
else {
vErrors.push(err118);
}
errors++;
}
}
}
else {
const err119 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err119];
}
else {
vErrors.push(err119);
}
errors++;
}
var _valid4 = _errs106 === errors;
valid25 = valid25 || _valid4;
if(_valid4){
var props3 = true;
}
const _errs112 = errors;
if(data42 && typeof data42 == "object" && !Array.isArray(data42)){
if(data42.kind === undefined){
const err120 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err120];
}
else {
vErrors.push(err120);
}
errors++;
}
if(data42.slot === undefined){
const err121 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err121];
}
else {
vErrors.push(err121);
}
errors++;
}
for(const key13 in data42){
if(!((key13 === "kind") || (key13 === "slot"))){
const err122 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key13},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err122];
}
else {
vErrors.push(err122);
}
errors++;
}
}
if(data42.kind !== undefined){
if("reference" !== data42.kind){
const err123 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err123];
}
else {
vErrors.push(err123);
}
errors++;
}
}
if(data42.slot !== undefined){
let data46 = data42.slot;
if(typeof data46 === "string"){
if(func1(data46) < 1){
const err124 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err124];
}
else {
vErrors.push(err124);
}
errors++;
}
}
else {
const err125 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err125];
}
else {
vErrors.push(err125);
}
errors++;
}
}
}
else {
const err126 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err126];
}
else {
vErrors.push(err126);
}
errors++;
}
var _valid4 = _errs112 === errors;
valid25 = valid25 || _valid4;
if(_valid4){
if(props3 !== true){
props3 = true;
}
}
const _errs118 = errors;
if(data42 && typeof data42 == "object" && !Array.isArray(data42)){
if(data42.kind === undefined){
const err127 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err127];
}
else {
vErrors.push(err127);
}
errors++;
}
if(data42.nodeId === undefined){
const err128 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err128];
}
else {
vErrors.push(err128);
}
errors++;
}
if(data42.artifactId === undefined){
const err129 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err129];
}
else {
vErrors.push(err129);
}
errors++;
}
for(const key14 in data42){
if(!(((key14 === "kind") || (key14 === "nodeId")) || (key14 === "artifactId"))){
const err130 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key14},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err130];
}
else {
vErrors.push(err130);
}
errors++;
}
}
if(data42.kind !== undefined){
if("artifact" !== data42.kind){
const err131 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err131];
}
else {
vErrors.push(err131);
}
errors++;
}
}
if(data42.nodeId !== undefined){
let data48 = data42.nodeId;
if(typeof data48 === "string"){
if(func1(data48) < 1){
const err132 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err132];
}
else {
vErrors.push(err132);
}
errors++;
}
}
else {
const err133 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err133];
}
else {
vErrors.push(err133);
}
errors++;
}
}
if(data42.artifactId !== undefined){
let data49 = data42.artifactId;
if(typeof data49 === "string"){
if(func1(data49) < 1){
const err134 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err134];
}
else {
vErrors.push(err134);
}
errors++;
}
}
else {
const err135 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err135];
}
else {
vErrors.push(err135);
}
errors++;
}
}
}
else {
const err136 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err136];
}
else {
vErrors.push(err136);
}
errors++;
}
var _valid4 = _errs118 === errors;
valid25 = valid25 || _valid4;
if(_valid4){
if(props3 !== true){
props3 = true;
}
}
if(!valid25){
const err137 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err137];
}
else {
vErrors.push(err137);
}
errors++;
}
else {
errors = _errs105;
if(vErrors !== null){
if(_errs105){
vErrors.length = _errs105;
}
else {
vErrors = null;
}
}
}
}
if(data41.unit !== undefined){
let data50 = data41.unit;
if(!(((data50 === "px") || (data50 === "mm")) || (data50 === "m"))){
const err138 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from/unit",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[2].properties.from.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err138];
}
else {
vErrors.push(err138);
}
errors++;
}
}
}
else {
const err139 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/from",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/from/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err139];
}
else {
vErrors.push(err139);
}
errors++;
}
}
if(data17.to !== undefined){
let data51 = data17.to;
if(data51 && typeof data51 == "object" && !Array.isArray(data51)){
if(data51.frame === undefined){
const err140 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err140];
}
else {
vErrors.push(err140);
}
errors++;
}
if(data51.unit === undefined){
const err141 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err141];
}
else {
vErrors.push(err141);
}
errors++;
}
for(const key15 in data51){
if(!((key15 === "frame") || (key15 === "unit"))){
const err142 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key15},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err142];
}
else {
vErrors.push(err142);
}
errors++;
}
}
if(data51.frame !== undefined){
let data52 = data51.frame;
const _errs131 = errors;
let valid30 = false;
const _errs132 = errors;
if(data52 && typeof data52 == "object" && !Array.isArray(data52)){
if(data52.kind === undefined){
const err143 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err143];
}
else {
vErrors.push(err143);
}
errors++;
}
if(data52.slot === undefined){
const err144 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err144];
}
else {
vErrors.push(err144);
}
errors++;
}
for(const key16 in data52){
if(!((key16 === "kind") || (key16 === "slot"))){
const err145 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key16},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err145];
}
else {
vErrors.push(err145);
}
errors++;
}
}
if(data52.kind !== undefined){
if("input" !== data52.kind){
const err146 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err146];
}
else {
vErrors.push(err146);
}
errors++;
}
}
if(data52.slot !== undefined){
let data54 = data52.slot;
if(typeof data54 === "string"){
if(func1(data54) < 1){
const err147 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err147];
}
else {
vErrors.push(err147);
}
errors++;
}
}
else {
const err148 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err148];
}
else {
vErrors.push(err148);
}
errors++;
}
}
}
else {
const err149 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err149];
}
else {
vErrors.push(err149);
}
errors++;
}
var _valid5 = _errs132 === errors;
valid30 = valid30 || _valid5;
if(_valid5){
var props4 = true;
}
const _errs138 = errors;
if(data52 && typeof data52 == "object" && !Array.isArray(data52)){
if(data52.kind === undefined){
const err150 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err150];
}
else {
vErrors.push(err150);
}
errors++;
}
if(data52.slot === undefined){
const err151 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err151];
}
else {
vErrors.push(err151);
}
errors++;
}
for(const key17 in data52){
if(!((key17 === "kind") || (key17 === "slot"))){
const err152 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key17},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err152];
}
else {
vErrors.push(err152);
}
errors++;
}
}
if(data52.kind !== undefined){
if("reference" !== data52.kind){
const err153 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err153];
}
else {
vErrors.push(err153);
}
errors++;
}
}
if(data52.slot !== undefined){
let data56 = data52.slot;
if(typeof data56 === "string"){
if(func1(data56) < 1){
const err154 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err154];
}
else {
vErrors.push(err154);
}
errors++;
}
}
else {
const err155 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/slot",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err155];
}
else {
vErrors.push(err155);
}
errors++;
}
}
}
else {
const err156 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err156];
}
else {
vErrors.push(err156);
}
errors++;
}
var _valid5 = _errs138 === errors;
valid30 = valid30 || _valid5;
if(_valid5){
if(props4 !== true){
props4 = true;
}
}
const _errs144 = errors;
if(data52 && typeof data52 == "object" && !Array.isArray(data52)){
if(data52.kind === undefined){
const err157 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err157];
}
else {
vErrors.push(err157);
}
errors++;
}
if(data52.nodeId === undefined){
const err158 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err158];
}
else {
vErrors.push(err158);
}
errors++;
}
if(data52.artifactId === undefined){
const err159 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err159];
}
else {
vErrors.push(err159);
}
errors++;
}
for(const key18 in data52){
if(!(((key18 === "kind") || (key18 === "nodeId")) || (key18 === "artifactId"))){
const err160 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key18},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err160];
}
else {
vErrors.push(err160);
}
errors++;
}
}
if(data52.kind !== undefined){
if("artifact" !== data52.kind){
const err161 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err161];
}
else {
vErrors.push(err161);
}
errors++;
}
}
if(data52.nodeId !== undefined){
let data58 = data52.nodeId;
if(typeof data58 === "string"){
if(func1(data58) < 1){
const err162 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err162];
}
else {
vErrors.push(err162);
}
errors++;
}
}
else {
const err163 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/nodeId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err163];
}
else {
vErrors.push(err163);
}
errors++;
}
}
if(data52.artifactId !== undefined){
let data59 = data52.artifactId;
if(typeof data59 === "string"){
if(func1(data59) < 1){
const err164 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err164];
}
else {
vErrors.push(err164);
}
errors++;
}
}
else {
const err165 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame/artifactId",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err165];
}
else {
vErrors.push(err165);
}
errors++;
}
}
}
else {
const err166 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err166];
}
else {
vErrors.push(err166);
}
errors++;
}
var _valid5 = _errs144 === errors;
valid30 = valid30 || _valid5;
if(_valid5){
if(props4 !== true){
props4 = true;
}
}
if(!valid30){
const err167 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/frame",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err167];
}
else {
vErrors.push(err167);
}
errors++;
}
else {
errors = _errs131;
if(vErrors !== null){
if(_errs131){
vErrors.length = _errs131;
}
else {
vErrors = null;
}
}
}
}
if(data51.unit !== undefined){
let data60 = data51.unit;
if(!(((data60 === "px") || (data60 === "mm")) || (data60 === "m"))){
const err168 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to/unit",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[2].properties.to.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err168];
}
else {
vErrors.push(err168);
}
errors++;
}
}
}
else {
const err169 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/to",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/properties/to/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err169];
}
else {
vErrors.push(err169);
}
errors++;
}
}
}
else {
const err170 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err170];
}
else {
vErrors.push(err170);
}
errors++;
}
var _valid1 = _errs97 === errors;
valid10 = valid10 || _valid1;
if(_valid1){
if(props1 !== true){
props1 = true;
}
}
const _errs153 = errors;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.kind === undefined){
const err171 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err171];
}
else {
vErrors.push(err171);
}
errors++;
}
if(data17.unit === undefined){
const err172 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err172];
}
else {
vErrors.push(err172);
}
errors++;
}
for(const key19 in data17){
if(!((key19 === "kind") || (key19 === "unit"))){
const err173 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key19},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err173];
}
else {
vErrors.push(err173);
}
errors++;
}
}
if(data17.kind !== undefined){
if("measurement" !== data17.kind){
const err174 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/properties/kind/const",keyword:"const",params:{allowedValue: "measurement"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err174];
}
else {
vErrors.push(err174);
}
errors++;
}
}
if(data17.unit !== undefined){
let data62 = data17.unit;
if(typeof data62 === "string"){
if(func1(data62) < 1){
const err175 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/unit",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/properties/unit/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err175];
}
else {
vErrors.push(err175);
}
errors++;
}
}
else {
const err176 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/unit",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/properties/unit/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err176];
}
else {
vErrors.push(err176);
}
errors++;
}
}
}
else {
const err177 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/3/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err177];
}
else {
vErrors.push(err177);
}
errors++;
}
var _valid1 = _errs153 === errors;
valid10 = valid10 || _valid1;
if(_valid1){
if(props1 !== true){
props1 = true;
}
}
const _errs159 = errors;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.kind === undefined){
const err178 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err178];
}
else {
vErrors.push(err178);
}
errors++;
}
if(data17.categories === undefined){
const err179 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/required",keyword:"required",params:{missingProperty: "categories"},message:"must have required property '"+"categories"+"'"};
if(vErrors === null){
vErrors = [err179];
}
else {
vErrors.push(err179);
}
errors++;
}
for(const key20 in data17){
if(!((key20 === "kind") || (key20 === "categories"))){
const err180 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key20},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err180];
}
else {
vErrors.push(err180);
}
errors++;
}
}
if(data17.kind !== undefined){
if("classification" !== data17.kind){
const err181 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/properties/kind/const",keyword:"const",params:{allowedValue: "classification"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err181];
}
else {
vErrors.push(err181);
}
errors++;
}
}
if(data17.categories !== undefined){
let data64 = data17.categories;
if(Array.isArray(data64)){
if(data64.length < 1){
const err182 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/categories",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/properties/categories/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err182];
}
else {
vErrors.push(err182);
}
errors++;
}
const len2 = data64.length;
for(let i2=0; i2<len2; i2++){
let data65 = data64[i2];
if(typeof data65 === "string"){
if(func1(data65) < 1){
const err183 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/categories/" + i2,schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/properties/categories/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err183];
}
else {
vErrors.push(err183);
}
errors++;
}
}
else {
const err184 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/categories/" + i2,schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/properties/categories/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err184];
}
else {
vErrors.push(err184);
}
errors++;
}
}
let i3 = data64.length;
let j0;
if(i3 > 1){
const indices0 = {};
for(;i3--;){
let item0 = data64[i3];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err185 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/categories",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/properties/categories/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i3+" are identical)"};
if(vErrors === null){
vErrors = [err185];
}
else {
vErrors.push(err185);
}
errors++;
break;
}
indices0[item0] = i3;
}
}
}
else {
const err186 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/categories",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/properties/categories/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err186];
}
else {
vErrors.push(err186);
}
errors++;
}
}
}
else {
const err187 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/4/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err187];
}
else {
vErrors.push(err187);
}
errors++;
}
var _valid1 = _errs159 === errors;
valid10 = valid10 || _valid1;
if(_valid1){
if(props1 !== true){
props1 = true;
}
}
const _errs167 = errors;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.kind === undefined){
const err188 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/5/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err188];
}
else {
vErrors.push(err188);
}
errors++;
}
for(const key21 in data17){
if(!(key21 === "kind")){
const err189 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/5/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key21},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err189];
}
else {
vErrors.push(err189);
}
errors++;
}
}
if(data17.kind !== undefined){
let data66 = data17.kind;
if(!((data66 === "json") || (data66 === "file"))){
const err190 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract/kind",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/5/properties/kind/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.dataContract.anyOf[5].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err190];
}
else {
vErrors.push(err190);
}
errors++;
}
}
}
else {
const err191 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf/5/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err191];
}
else {
vErrors.push(err191);
}
errors++;
}
var _valid1 = _errs167 === errors;
valid10 = valid10 || _valid1;
if(_valid1){
if(props1 !== true){
props1 = true;
}
}
if(!valid10){
const err192 = {instancePath:instancePath+"/expected_outputs/" + i1+"/dataContract",schemaPath:"#/properties/expected_outputs/items/properties/dataContract/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err192];
}
else {
vErrors.push(err192);
}
errors++;
}
else {
errors = _errs36;
if(vErrors !== null){
if(_errs36){
vErrors.length = _errs36;
}
else {
vErrors = null;
}
}
}
}
if(data14.role !== undefined){
let data67 = data14.role;
if(!((data67 === "result") || (data67 === "intermediate"))){
const err193 = {instancePath:instancePath+"/expected_outputs/" + i1+"/role",schemaPath:"#/properties/expected_outputs/items/properties/role/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.role.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err193];
}
else {
vErrors.push(err193);
}
errors++;
}
}
if(data14.meaning !== undefined){
let data68 = data14.meaning;
if(data68 && typeof data68 == "object" && !Array.isArray(data68)){
if(data68.aboutIds === undefined){
const err194 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning",schemaPath:"#/properties/expected_outputs/items/properties/meaning/required",keyword:"required",params:{missingProperty: "aboutIds"},message:"must have required property '"+"aboutIds"+"'"};
if(vErrors === null){
vErrors = [err194];
}
else {
vErrors.push(err194);
}
errors++;
}
if(data68.role === undefined){
const err195 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning",schemaPath:"#/properties/expected_outputs/items/properties/meaning/required",keyword:"required",params:{missingProperty: "role"},message:"must have required property '"+"role"+"'"};
if(vErrors === null){
vErrors = [err195];
}
else {
vErrors.push(err195);
}
errors++;
}
for(const key22 in data68){
if(!((key22 === "aboutIds") || (key22 === "role"))){
const err196 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning",schemaPath:"#/properties/expected_outputs/items/properties/meaning/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key22},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err196];
}
else {
vErrors.push(err196);
}
errors++;
}
}
if(data68.aboutIds !== undefined){
let data69 = data68.aboutIds;
if(Array.isArray(data69)){
if(data69.length > 256){
const err197 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds",schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/maxItems",keyword:"maxItems",params:{limit: 256},message:"must NOT have more than 256 items"};
if(vErrors === null){
vErrors = [err197];
}
else {
vErrors.push(err197);
}
errors++;
}
if(data69.length < 1){
const err198 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds",schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err198];
}
else {
vErrors.push(err198);
}
errors++;
}
const len3 = data69.length;
for(let i4=0; i4<len3; i4++){
let data70 = data69[i4];
if(typeof data70 === "string"){
if(func1(data70) > 200){
const err199 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds/" + i4,schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/items/maxLength",keyword:"maxLength",params:{limit: 200},message:"must NOT have more than 200 characters"};
if(vErrors === null){
vErrors = [err199];
}
else {
vErrors.push(err199);
}
errors++;
}
if(func1(data70) < 1){
const err200 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds/" + i4,schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err200];
}
else {
vErrors.push(err200);
}
errors++;
}
}
else {
const err201 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds/" + i4,schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err201];
}
else {
vErrors.push(err201);
}
errors++;
}
}
let i5 = data69.length;
let j1;
if(i5 > 1){
const indices1 = {};
for(;i5--;){
let item1 = data69[i5];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j1 = indices1[item1];
const err202 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds",schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/uniqueItems",keyword:"uniqueItems",params:{i: i5, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i5+" are identical)"};
if(vErrors === null){
vErrors = [err202];
}
else {
vErrors.push(err202);
}
errors++;
break;
}
indices1[item1] = i5;
}
}
}
else {
const err203 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/aboutIds",schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/aboutIds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err203];
}
else {
vErrors.push(err203);
}
errors++;
}
}
if(data68.role !== undefined){
let data71 = data68.role;
if(!((((data71 === "observation") || (data71 === "estimate")) || (data71 === "measurement")) || (data71 === "context"))){
const err204 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning/role",schemaPath:"#/properties/expected_outputs/items/properties/meaning/properties/role/enum",keyword:"enum",params:{allowedValues: schema41.properties.expected_outputs.items.properties.meaning.properties.role.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err204];
}
else {
vErrors.push(err204);
}
errors++;
}
}
}
else {
const err205 = {instancePath:instancePath+"/expected_outputs/" + i1+"/meaning",schemaPath:"#/properties/expected_outputs/items/properties/meaning/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err205];
}
else {
vErrors.push(err205);
}
errors++;
}
}
}
else {
const err206 = {instancePath:instancePath+"/expected_outputs/" + i1,schemaPath:"#/properties/expected_outputs/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err206];
}
else {
vErrors.push(err206);
}
errors++;
}
}
}
else {
const err207 = {instancePath:instancePath+"/expected_outputs",schemaPath:"#/properties/expected_outputs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err207];
}
else {
vErrors.push(err207);
}
errors++;
}
}
if(data.inputs !== undefined){
let data72 = data.inputs;
if(data72 && typeof data72 == "object" && !Array.isArray(data72)){
for(const key23 in data72){
let data73 = data72[key23];
if(data73 && typeof data73 == "object" && !Array.isArray(data73)){
if(data73.nodeId === undefined){
const err208 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/inputs/additionalProperties/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err208];
}
else {
vErrors.push(err208);
}
errors++;
}
if(data73.artifactId === undefined){
const err209 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/inputs/additionalProperties/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err209];
}
else {
vErrors.push(err209);
}
errors++;
}
if(data73.nodeId !== undefined){
let data74 = data73.nodeId;
if(typeof data74 === "string"){
if(func1(data74) < 1){
const err210 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err210];
}
else {
vErrors.push(err210);
}
errors++;
}
}
else {
const err211 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err211];
}
else {
vErrors.push(err211);
}
errors++;
}
}
if(data73.artifactId !== undefined){
let data75 = data73.artifactId;
if(typeof data75 === "string"){
if(func1(data75) < 1){
const err212 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err212];
}
else {
vErrors.push(err212);
}
errors++;
}
}
else {
const err213 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err213];
}
else {
vErrors.push(err213);
}
errors++;
}
}
if(data73.dataContract !== undefined){
let data76 = data73.dataContract;
const _errs190 = errors;
let valid46 = false;
const _errs191 = errors;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
if(data76.kind === undefined){
const err214 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err214];
}
else {
vErrors.push(err214);
}
errors++;
}
if(data76.coordinates === undefined){
const err215 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/required",keyword:"required",params:{missingProperty: "coordinates"},message:"must have required property '"+"coordinates"+"'"};
if(vErrors === null){
vErrors = [err215];
}
else {
vErrors.push(err215);
}
errors++;
}
for(const key24 in data76){
if(!((key24 === "kind") || (key24 === "coordinates"))){
const err216 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key24},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err216];
}
else {
vErrors.push(err216);
}
errors++;
}
}
if(data76.kind !== undefined){
let data77 = data76.kind;
if(!((data77 === "image") || (data77 === "mask"))){
const err217 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/kind/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[0].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err217];
}
else {
vErrors.push(err217);
}
errors++;
}
}
if(data76.coordinates !== undefined){
let data78 = data76.coordinates;
if(data78 && typeof data78 == "object" && !Array.isArray(data78)){
if(data78.frame === undefined){
const err218 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err218];
}
else {
vErrors.push(err218);
}
errors++;
}
if(data78.unit === undefined){
const err219 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err219];
}
else {
vErrors.push(err219);
}
errors++;
}
for(const key25 in data78){
if(!((key25 === "frame") || (key25 === "unit"))){
const err220 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key25},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err220];
}
else {
vErrors.push(err220);
}
errors++;
}
}
if(data78.frame !== undefined){
let data79 = data78.frame;
const _errs199 = errors;
let valid49 = false;
const _errs200 = errors;
if(data79 && typeof data79 == "object" && !Array.isArray(data79)){
if(data79.kind === undefined){
const err221 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err221];
}
else {
vErrors.push(err221);
}
errors++;
}
if(data79.slot === undefined){
const err222 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err222];
}
else {
vErrors.push(err222);
}
errors++;
}
for(const key26 in data79){
if(!((key26 === "kind") || (key26 === "slot"))){
const err223 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key26},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err223];
}
else {
vErrors.push(err223);
}
errors++;
}
}
if(data79.kind !== undefined){
if("input" !== data79.kind){
const err224 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err224];
}
else {
vErrors.push(err224);
}
errors++;
}
}
if(data79.slot !== undefined){
let data81 = data79.slot;
if(typeof data81 === "string"){
if(func1(data81) < 1){
const err225 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err225];
}
else {
vErrors.push(err225);
}
errors++;
}
}
else {
const err226 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err226];
}
else {
vErrors.push(err226);
}
errors++;
}
}
}
else {
const err227 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err227];
}
else {
vErrors.push(err227);
}
errors++;
}
var _valid7 = _errs200 === errors;
valid49 = valid49 || _valid7;
if(_valid7){
var props5 = true;
}
const _errs206 = errors;
if(data79 && typeof data79 == "object" && !Array.isArray(data79)){
if(data79.kind === undefined){
const err228 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err228];
}
else {
vErrors.push(err228);
}
errors++;
}
if(data79.slot === undefined){
const err229 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err229];
}
else {
vErrors.push(err229);
}
errors++;
}
for(const key27 in data79){
if(!((key27 === "kind") || (key27 === "slot"))){
const err230 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key27},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err230];
}
else {
vErrors.push(err230);
}
errors++;
}
}
if(data79.kind !== undefined){
if("reference" !== data79.kind){
const err231 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err231];
}
else {
vErrors.push(err231);
}
errors++;
}
}
if(data79.slot !== undefined){
let data83 = data79.slot;
if(typeof data83 === "string"){
if(func1(data83) < 1){
const err232 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err232];
}
else {
vErrors.push(err232);
}
errors++;
}
}
else {
const err233 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err233];
}
else {
vErrors.push(err233);
}
errors++;
}
}
}
else {
const err234 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err234];
}
else {
vErrors.push(err234);
}
errors++;
}
var _valid7 = _errs206 === errors;
valid49 = valid49 || _valid7;
if(_valid7){
if(props5 !== true){
props5 = true;
}
}
const _errs212 = errors;
if(data79 && typeof data79 == "object" && !Array.isArray(data79)){
if(data79.kind === undefined){
const err235 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err235];
}
else {
vErrors.push(err235);
}
errors++;
}
if(data79.nodeId === undefined){
const err236 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err236];
}
else {
vErrors.push(err236);
}
errors++;
}
if(data79.artifactId === undefined){
const err237 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err237];
}
else {
vErrors.push(err237);
}
errors++;
}
for(const key28 in data79){
if(!(((key28 === "kind") || (key28 === "nodeId")) || (key28 === "artifactId"))){
const err238 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key28},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err238];
}
else {
vErrors.push(err238);
}
errors++;
}
}
if(data79.kind !== undefined){
if("artifact" !== data79.kind){
const err239 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err239];
}
else {
vErrors.push(err239);
}
errors++;
}
}
if(data79.nodeId !== undefined){
let data85 = data79.nodeId;
if(typeof data85 === "string"){
if(func1(data85) < 1){
const err240 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err240];
}
else {
vErrors.push(err240);
}
errors++;
}
}
else {
const err241 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err241];
}
else {
vErrors.push(err241);
}
errors++;
}
}
if(data79.artifactId !== undefined){
let data86 = data79.artifactId;
if(typeof data86 === "string"){
if(func1(data86) < 1){
const err242 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err242];
}
else {
vErrors.push(err242);
}
errors++;
}
}
else {
const err243 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err243];
}
else {
vErrors.push(err243);
}
errors++;
}
}
}
else {
const err244 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err244];
}
else {
vErrors.push(err244);
}
errors++;
}
var _valid7 = _errs212 === errors;
valid49 = valid49 || _valid7;
if(_valid7){
if(props5 !== true){
props5 = true;
}
}
if(!valid49){
const err245 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err245];
}
else {
vErrors.push(err245);
}
errors++;
}
else {
errors = _errs199;
if(vErrors !== null){
if(_errs199){
vErrors.length = _errs199;
}
else {
vErrors = null;
}
}
}
}
if(data78.unit !== undefined){
let data87 = data78.unit;
if(!(((data87 === "px") || (data87 === "mm")) || (data87 === "m"))){
const err246 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/unit",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[0].properties.coordinates.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err246];
}
else {
vErrors.push(err246);
}
errors++;
}
}
}
else {
const err247 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/properties/coordinates/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err247];
}
else {
vErrors.push(err247);
}
errors++;
}
}
}
else {
const err248 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err248];
}
else {
vErrors.push(err248);
}
errors++;
}
var _valid6 = _errs191 === errors;
valid46 = valid46 || _valid6;
if(_valid6){
var props6 = true;
}
const _errs221 = errors;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
if(data76.kind === undefined){
const err249 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err249];
}
else {
vErrors.push(err249);
}
errors++;
}
if(data76.coordinates === undefined){
const err250 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/required",keyword:"required",params:{missingProperty: "coordinates"},message:"must have required property '"+"coordinates"+"'"};
if(vErrors === null){
vErrors = [err250];
}
else {
vErrors.push(err250);
}
errors++;
}
for(const key29 in data76){
if(!((key29 === "kind") || (key29 === "coordinates"))){
const err251 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key29},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err251];
}
else {
vErrors.push(err251);
}
errors++;
}
}
if(data76.kind !== undefined){
let data88 = data76.kind;
if(!(((data88 === "points") || (data88 === "contours")) || (data88 === "roi"))){
const err252 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/kind/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[1].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err252];
}
else {
vErrors.push(err252);
}
errors++;
}
}
if(data76.coordinates !== undefined){
let data89 = data76.coordinates;
if(data89 && typeof data89 == "object" && !Array.isArray(data89)){
if(data89.frame === undefined){
const err253 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err253];
}
else {
vErrors.push(err253);
}
errors++;
}
if(data89.unit === undefined){
const err254 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err254];
}
else {
vErrors.push(err254);
}
errors++;
}
for(const key30 in data89){
if(!((key30 === "frame") || (key30 === "unit"))){
const err255 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key30},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err255];
}
else {
vErrors.push(err255);
}
errors++;
}
}
if(data89.frame !== undefined){
let data90 = data89.frame;
const _errs229 = errors;
let valid55 = false;
const _errs230 = errors;
if(data90 && typeof data90 == "object" && !Array.isArray(data90)){
if(data90.kind === undefined){
const err256 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err256];
}
else {
vErrors.push(err256);
}
errors++;
}
if(data90.slot === undefined){
const err257 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err257];
}
else {
vErrors.push(err257);
}
errors++;
}
for(const key31 in data90){
if(!((key31 === "kind") || (key31 === "slot"))){
const err258 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key31},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err258];
}
else {
vErrors.push(err258);
}
errors++;
}
}
if(data90.kind !== undefined){
if("input" !== data90.kind){
const err259 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err259];
}
else {
vErrors.push(err259);
}
errors++;
}
}
if(data90.slot !== undefined){
let data92 = data90.slot;
if(typeof data92 === "string"){
if(func1(data92) < 1){
const err260 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err260];
}
else {
vErrors.push(err260);
}
errors++;
}
}
else {
const err261 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err261];
}
else {
vErrors.push(err261);
}
errors++;
}
}
}
else {
const err262 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err262];
}
else {
vErrors.push(err262);
}
errors++;
}
var _valid8 = _errs230 === errors;
valid55 = valid55 || _valid8;
if(_valid8){
var props7 = true;
}
const _errs236 = errors;
if(data90 && typeof data90 == "object" && !Array.isArray(data90)){
if(data90.kind === undefined){
const err263 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err263];
}
else {
vErrors.push(err263);
}
errors++;
}
if(data90.slot === undefined){
const err264 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err264];
}
else {
vErrors.push(err264);
}
errors++;
}
for(const key32 in data90){
if(!((key32 === "kind") || (key32 === "slot"))){
const err265 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key32},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err265];
}
else {
vErrors.push(err265);
}
errors++;
}
}
if(data90.kind !== undefined){
if("reference" !== data90.kind){
const err266 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err266];
}
else {
vErrors.push(err266);
}
errors++;
}
}
if(data90.slot !== undefined){
let data94 = data90.slot;
if(typeof data94 === "string"){
if(func1(data94) < 1){
const err267 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err267];
}
else {
vErrors.push(err267);
}
errors++;
}
}
else {
const err268 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err268];
}
else {
vErrors.push(err268);
}
errors++;
}
}
}
else {
const err269 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err269];
}
else {
vErrors.push(err269);
}
errors++;
}
var _valid8 = _errs236 === errors;
valid55 = valid55 || _valid8;
if(_valid8){
if(props7 !== true){
props7 = true;
}
}
const _errs242 = errors;
if(data90 && typeof data90 == "object" && !Array.isArray(data90)){
if(data90.kind === undefined){
const err270 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err270];
}
else {
vErrors.push(err270);
}
errors++;
}
if(data90.nodeId === undefined){
const err271 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err271];
}
else {
vErrors.push(err271);
}
errors++;
}
if(data90.artifactId === undefined){
const err272 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err272];
}
else {
vErrors.push(err272);
}
errors++;
}
for(const key33 in data90){
if(!(((key33 === "kind") || (key33 === "nodeId")) || (key33 === "artifactId"))){
const err273 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key33},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err273];
}
else {
vErrors.push(err273);
}
errors++;
}
}
if(data90.kind !== undefined){
if("artifact" !== data90.kind){
const err274 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err274];
}
else {
vErrors.push(err274);
}
errors++;
}
}
if(data90.nodeId !== undefined){
let data96 = data90.nodeId;
if(typeof data96 === "string"){
if(func1(data96) < 1){
const err275 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err275];
}
else {
vErrors.push(err275);
}
errors++;
}
}
else {
const err276 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err276];
}
else {
vErrors.push(err276);
}
errors++;
}
}
if(data90.artifactId !== undefined){
let data97 = data90.artifactId;
if(typeof data97 === "string"){
if(func1(data97) < 1){
const err277 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err277];
}
else {
vErrors.push(err277);
}
errors++;
}
}
else {
const err278 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err278];
}
else {
vErrors.push(err278);
}
errors++;
}
}
}
else {
const err279 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err279];
}
else {
vErrors.push(err279);
}
errors++;
}
var _valid8 = _errs242 === errors;
valid55 = valid55 || _valid8;
if(_valid8){
if(props7 !== true){
props7 = true;
}
}
if(!valid55){
const err280 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err280];
}
else {
vErrors.push(err280);
}
errors++;
}
else {
errors = _errs229;
if(vErrors !== null){
if(_errs229){
vErrors.length = _errs229;
}
else {
vErrors = null;
}
}
}
}
if(data89.unit !== undefined){
let data98 = data89.unit;
if(!(((data98 === "px") || (data98 === "mm")) || (data98 === "m"))){
const err281 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates/unit",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[1].properties.coordinates.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err281];
}
else {
vErrors.push(err281);
}
errors++;
}
}
}
else {
const err282 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/coordinates",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/properties/coordinates/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err282];
}
else {
vErrors.push(err282);
}
errors++;
}
}
}
else {
const err283 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err283];
}
else {
vErrors.push(err283);
}
errors++;
}
var _valid6 = _errs221 === errors;
valid46 = valid46 || _valid6;
if(_valid6){
if(props6 !== true){
props6 = true;
}
}
const _errs251 = errors;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
if(data76.kind === undefined){
const err284 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err284];
}
else {
vErrors.push(err284);
}
errors++;
}
if(data76.from === undefined){
const err285 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/required",keyword:"required",params:{missingProperty: "from"},message:"must have required property '"+"from"+"'"};
if(vErrors === null){
vErrors = [err285];
}
else {
vErrors.push(err285);
}
errors++;
}
if(data76.to === undefined){
const err286 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/required",keyword:"required",params:{missingProperty: "to"},message:"must have required property '"+"to"+"'"};
if(vErrors === null){
vErrors = [err286];
}
else {
vErrors.push(err286);
}
errors++;
}
for(const key34 in data76){
if(!(((key34 === "kind") || (key34 === "from")) || (key34 === "to"))){
const err287 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key34},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err287];
}
else {
vErrors.push(err287);
}
errors++;
}
}
if(data76.kind !== undefined){
if("homography" !== data76.kind){
const err288 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "homography"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err288];
}
else {
vErrors.push(err288);
}
errors++;
}
}
if(data76.from !== undefined){
let data100 = data76.from;
if(data100 && typeof data100 == "object" && !Array.isArray(data100)){
if(data100.frame === undefined){
const err289 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err289];
}
else {
vErrors.push(err289);
}
errors++;
}
if(data100.unit === undefined){
const err290 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err290];
}
else {
vErrors.push(err290);
}
errors++;
}
for(const key35 in data100){
if(!((key35 === "frame") || (key35 === "unit"))){
const err291 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key35},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err291];
}
else {
vErrors.push(err291);
}
errors++;
}
}
if(data100.frame !== undefined){
let data101 = data100.frame;
const _errs259 = errors;
let valid61 = false;
const _errs260 = errors;
if(data101 && typeof data101 == "object" && !Array.isArray(data101)){
if(data101.kind === undefined){
const err292 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err292];
}
else {
vErrors.push(err292);
}
errors++;
}
if(data101.slot === undefined){
const err293 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err293];
}
else {
vErrors.push(err293);
}
errors++;
}
for(const key36 in data101){
if(!((key36 === "kind") || (key36 === "slot"))){
const err294 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key36},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err294];
}
else {
vErrors.push(err294);
}
errors++;
}
}
if(data101.kind !== undefined){
if("input" !== data101.kind){
const err295 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err295];
}
else {
vErrors.push(err295);
}
errors++;
}
}
if(data101.slot !== undefined){
let data103 = data101.slot;
if(typeof data103 === "string"){
if(func1(data103) < 1){
const err296 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err296];
}
else {
vErrors.push(err296);
}
errors++;
}
}
else {
const err297 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err297];
}
else {
vErrors.push(err297);
}
errors++;
}
}
}
else {
const err298 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err298];
}
else {
vErrors.push(err298);
}
errors++;
}
var _valid9 = _errs260 === errors;
valid61 = valid61 || _valid9;
if(_valid9){
var props8 = true;
}
const _errs266 = errors;
if(data101 && typeof data101 == "object" && !Array.isArray(data101)){
if(data101.kind === undefined){
const err299 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err299];
}
else {
vErrors.push(err299);
}
errors++;
}
if(data101.slot === undefined){
const err300 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err300];
}
else {
vErrors.push(err300);
}
errors++;
}
for(const key37 in data101){
if(!((key37 === "kind") || (key37 === "slot"))){
const err301 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key37},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err301];
}
else {
vErrors.push(err301);
}
errors++;
}
}
if(data101.kind !== undefined){
if("reference" !== data101.kind){
const err302 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err302];
}
else {
vErrors.push(err302);
}
errors++;
}
}
if(data101.slot !== undefined){
let data105 = data101.slot;
if(typeof data105 === "string"){
if(func1(data105) < 1){
const err303 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err303];
}
else {
vErrors.push(err303);
}
errors++;
}
}
else {
const err304 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err304];
}
else {
vErrors.push(err304);
}
errors++;
}
}
}
else {
const err305 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err305];
}
else {
vErrors.push(err305);
}
errors++;
}
var _valid9 = _errs266 === errors;
valid61 = valid61 || _valid9;
if(_valid9){
if(props8 !== true){
props8 = true;
}
}
const _errs272 = errors;
if(data101 && typeof data101 == "object" && !Array.isArray(data101)){
if(data101.kind === undefined){
const err306 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err306];
}
else {
vErrors.push(err306);
}
errors++;
}
if(data101.nodeId === undefined){
const err307 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err307];
}
else {
vErrors.push(err307);
}
errors++;
}
if(data101.artifactId === undefined){
const err308 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err308];
}
else {
vErrors.push(err308);
}
errors++;
}
for(const key38 in data101){
if(!(((key38 === "kind") || (key38 === "nodeId")) || (key38 === "artifactId"))){
const err309 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key38},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err309];
}
else {
vErrors.push(err309);
}
errors++;
}
}
if(data101.kind !== undefined){
if("artifact" !== data101.kind){
const err310 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err310];
}
else {
vErrors.push(err310);
}
errors++;
}
}
if(data101.nodeId !== undefined){
let data107 = data101.nodeId;
if(typeof data107 === "string"){
if(func1(data107) < 1){
const err311 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err311];
}
else {
vErrors.push(err311);
}
errors++;
}
}
else {
const err312 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err312];
}
else {
vErrors.push(err312);
}
errors++;
}
}
if(data101.artifactId !== undefined){
let data108 = data101.artifactId;
if(typeof data108 === "string"){
if(func1(data108) < 1){
const err313 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err313];
}
else {
vErrors.push(err313);
}
errors++;
}
}
else {
const err314 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err314];
}
else {
vErrors.push(err314);
}
errors++;
}
}
}
else {
const err315 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err315];
}
else {
vErrors.push(err315);
}
errors++;
}
var _valid9 = _errs272 === errors;
valid61 = valid61 || _valid9;
if(_valid9){
if(props8 !== true){
props8 = true;
}
}
if(!valid61){
const err316 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err316];
}
else {
vErrors.push(err316);
}
errors++;
}
else {
errors = _errs259;
if(vErrors !== null){
if(_errs259){
vErrors.length = _errs259;
}
else {
vErrors = null;
}
}
}
}
if(data100.unit !== undefined){
let data109 = data100.unit;
if(!(((data109 === "px") || (data109 === "mm")) || (data109 === "m"))){
const err317 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from/unit",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[2].properties.from.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err317];
}
else {
vErrors.push(err317);
}
errors++;
}
}
}
else {
const err318 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/from",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/from/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err318];
}
else {
vErrors.push(err318);
}
errors++;
}
}
if(data76.to !== undefined){
let data110 = data76.to;
if(data110 && typeof data110 == "object" && !Array.isArray(data110)){
if(data110.frame === undefined){
const err319 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/required",keyword:"required",params:{missingProperty: "frame"},message:"must have required property '"+"frame"+"'"};
if(vErrors === null){
vErrors = [err319];
}
else {
vErrors.push(err319);
}
errors++;
}
if(data110.unit === undefined){
const err320 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err320];
}
else {
vErrors.push(err320);
}
errors++;
}
for(const key39 in data110){
if(!((key39 === "frame") || (key39 === "unit"))){
const err321 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key39},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err321];
}
else {
vErrors.push(err321);
}
errors++;
}
}
if(data110.frame !== undefined){
let data111 = data110.frame;
const _errs285 = errors;
let valid66 = false;
const _errs286 = errors;
if(data111 && typeof data111 == "object" && !Array.isArray(data111)){
if(data111.kind === undefined){
const err322 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err322];
}
else {
vErrors.push(err322);
}
errors++;
}
if(data111.slot === undefined){
const err323 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err323];
}
else {
vErrors.push(err323);
}
errors++;
}
for(const key40 in data111){
if(!((key40 === "kind") || (key40 === "slot"))){
const err324 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key40},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err324];
}
else {
vErrors.push(err324);
}
errors++;
}
}
if(data111.kind !== undefined){
if("input" !== data111.kind){
const err325 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/properties/kind/const",keyword:"const",params:{allowedValue: "input"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err325];
}
else {
vErrors.push(err325);
}
errors++;
}
}
if(data111.slot !== undefined){
let data113 = data111.slot;
if(typeof data113 === "string"){
if(func1(data113) < 1){
const err326 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err326];
}
else {
vErrors.push(err326);
}
errors++;
}
}
else {
const err327 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err327];
}
else {
vErrors.push(err327);
}
errors++;
}
}
}
else {
const err328 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err328];
}
else {
vErrors.push(err328);
}
errors++;
}
var _valid10 = _errs286 === errors;
valid66 = valid66 || _valid10;
if(_valid10){
var props9 = true;
}
const _errs292 = errors;
if(data111 && typeof data111 == "object" && !Array.isArray(data111)){
if(data111.kind === undefined){
const err329 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err329];
}
else {
vErrors.push(err329);
}
errors++;
}
if(data111.slot === undefined){
const err330 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/required",keyword:"required",params:{missingProperty: "slot"},message:"must have required property '"+"slot"+"'"};
if(vErrors === null){
vErrors = [err330];
}
else {
vErrors.push(err330);
}
errors++;
}
for(const key41 in data111){
if(!((key41 === "kind") || (key41 === "slot"))){
const err331 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key41},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err331];
}
else {
vErrors.push(err331);
}
errors++;
}
}
if(data111.kind !== undefined){
if("reference" !== data111.kind){
const err332 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/properties/kind/const",keyword:"const",params:{allowedValue: "reference"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err332];
}
else {
vErrors.push(err332);
}
errors++;
}
}
if(data111.slot !== undefined){
let data115 = data111.slot;
if(typeof data115 === "string"){
if(func1(data115) < 1){
const err333 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/properties/slot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err333];
}
else {
vErrors.push(err333);
}
errors++;
}
}
else {
const err334 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/slot",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/properties/slot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err334];
}
else {
vErrors.push(err334);
}
errors++;
}
}
}
else {
const err335 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err335];
}
else {
vErrors.push(err335);
}
errors++;
}
var _valid10 = _errs292 === errors;
valid66 = valid66 || _valid10;
if(_valid10){
if(props9 !== true){
props9 = true;
}
}
const _errs298 = errors;
if(data111 && typeof data111 == "object" && !Array.isArray(data111)){
if(data111.kind === undefined){
const err336 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err336];
}
else {
vErrors.push(err336);
}
errors++;
}
if(data111.nodeId === undefined){
const err337 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err337];
}
else {
vErrors.push(err337);
}
errors++;
}
if(data111.artifactId === undefined){
const err338 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/required",keyword:"required",params:{missingProperty: "artifactId"},message:"must have required property '"+"artifactId"+"'"};
if(vErrors === null){
vErrors = [err338];
}
else {
vErrors.push(err338);
}
errors++;
}
for(const key42 in data111){
if(!(((key42 === "kind") || (key42 === "nodeId")) || (key42 === "artifactId"))){
const err339 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key42},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err339];
}
else {
vErrors.push(err339);
}
errors++;
}
}
if(data111.kind !== undefined){
if("artifact" !== data111.kind){
const err340 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/kind/const",keyword:"const",params:{allowedValue: "artifact"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err340];
}
else {
vErrors.push(err340);
}
errors++;
}
}
if(data111.nodeId !== undefined){
let data117 = data111.nodeId;
if(typeof data117 === "string"){
if(func1(data117) < 1){
const err341 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err341];
}
else {
vErrors.push(err341);
}
errors++;
}
}
else {
const err342 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/nodeId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err342];
}
else {
vErrors.push(err342);
}
errors++;
}
}
if(data111.artifactId !== undefined){
let data118 = data111.artifactId;
if(typeof data118 === "string"){
if(func1(data118) < 1){
const err343 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/artifactId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err343];
}
else {
vErrors.push(err343);
}
errors++;
}
}
else {
const err344 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame/artifactId",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/properties/artifactId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err344];
}
else {
vErrors.push(err344);
}
errors++;
}
}
}
else {
const err345 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err345];
}
else {
vErrors.push(err345);
}
errors++;
}
var _valid10 = _errs298 === errors;
valid66 = valid66 || _valid10;
if(_valid10){
if(props9 !== true){
props9 = true;
}
}
if(!valid66){
const err346 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/frame",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/frame/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err346];
}
else {
vErrors.push(err346);
}
errors++;
}
else {
errors = _errs285;
if(vErrors !== null){
if(_errs285){
vErrors.length = _errs285;
}
else {
vErrors = null;
}
}
}
}
if(data110.unit !== undefined){
let data119 = data110.unit;
if(!(((data119 === "px") || (data119 === "mm")) || (data119 === "m"))){
const err347 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to/unit",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/properties/unit/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[2].properties.to.properties.unit.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err347];
}
else {
vErrors.push(err347);
}
errors++;
}
}
}
else {
const err348 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/to",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/properties/to/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err348];
}
else {
vErrors.push(err348);
}
errors++;
}
}
}
else {
const err349 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/2/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err349];
}
else {
vErrors.push(err349);
}
errors++;
}
var _valid6 = _errs251 === errors;
valid46 = valid46 || _valid6;
if(_valid6){
if(props6 !== true){
props6 = true;
}
}
const _errs307 = errors;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
if(data76.kind === undefined){
const err350 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err350];
}
else {
vErrors.push(err350);
}
errors++;
}
if(data76.unit === undefined){
const err351 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err351];
}
else {
vErrors.push(err351);
}
errors++;
}
for(const key43 in data76){
if(!((key43 === "kind") || (key43 === "unit"))){
const err352 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key43},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err352];
}
else {
vErrors.push(err352);
}
errors++;
}
}
if(data76.kind !== undefined){
if("measurement" !== data76.kind){
const err353 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/properties/kind/const",keyword:"const",params:{allowedValue: "measurement"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err353];
}
else {
vErrors.push(err353);
}
errors++;
}
}
if(data76.unit !== undefined){
let data121 = data76.unit;
if(typeof data121 === "string"){
if(func1(data121) < 1){
const err354 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/unit",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/properties/unit/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err354];
}
else {
vErrors.push(err354);
}
errors++;
}
}
else {
const err355 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/unit",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/properties/unit/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err355];
}
else {
vErrors.push(err355);
}
errors++;
}
}
}
else {
const err356 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/3/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err356];
}
else {
vErrors.push(err356);
}
errors++;
}
var _valid6 = _errs307 === errors;
valid46 = valid46 || _valid6;
if(_valid6){
if(props6 !== true){
props6 = true;
}
}
const _errs313 = errors;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
if(data76.kind === undefined){
const err357 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err357];
}
else {
vErrors.push(err357);
}
errors++;
}
if(data76.categories === undefined){
const err358 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/required",keyword:"required",params:{missingProperty: "categories"},message:"must have required property '"+"categories"+"'"};
if(vErrors === null){
vErrors = [err358];
}
else {
vErrors.push(err358);
}
errors++;
}
for(const key44 in data76){
if(!((key44 === "kind") || (key44 === "categories"))){
const err359 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key44},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err359];
}
else {
vErrors.push(err359);
}
errors++;
}
}
if(data76.kind !== undefined){
if("classification" !== data76.kind){
const err360 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/properties/kind/const",keyword:"const",params:{allowedValue: "classification"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err360];
}
else {
vErrors.push(err360);
}
errors++;
}
}
if(data76.categories !== undefined){
let data123 = data76.categories;
if(Array.isArray(data123)){
if(data123.length < 1){
const err361 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/categories",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/properties/categories/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err361];
}
else {
vErrors.push(err361);
}
errors++;
}
const len4 = data123.length;
for(let i6=0; i6<len4; i6++){
let data124 = data123[i6];
if(typeof data124 === "string"){
if(func1(data124) < 1){
const err362 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/categories/" + i6,schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/properties/categories/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err362];
}
else {
vErrors.push(err362);
}
errors++;
}
}
else {
const err363 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/categories/" + i6,schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/properties/categories/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err363];
}
else {
vErrors.push(err363);
}
errors++;
}
}
let i7 = data123.length;
let j2;
if(i7 > 1){
const indices2 = {};
for(;i7--;){
let item2 = data123[i7];
if(typeof item2 !== "string"){
continue;
}
if(typeof indices2[item2] == "number"){
j2 = indices2[item2];
const err364 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/categories",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/properties/categories/uniqueItems",keyword:"uniqueItems",params:{i: i7, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i7+" are identical)"};
if(vErrors === null){
vErrors = [err364];
}
else {
vErrors.push(err364);
}
errors++;
break;
}
indices2[item2] = i7;
}
}
}
else {
const err365 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/categories",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/properties/categories/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err365];
}
else {
vErrors.push(err365);
}
errors++;
}
}
}
else {
const err366 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/4/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err366];
}
else {
vErrors.push(err366);
}
errors++;
}
var _valid6 = _errs313 === errors;
valid46 = valid46 || _valid6;
if(_valid6){
if(props6 !== true){
props6 = true;
}
}
const _errs321 = errors;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
if(data76.kind === undefined){
const err367 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/5/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err367];
}
else {
vErrors.push(err367);
}
errors++;
}
for(const key45 in data76){
if(!(key45 === "kind")){
const err368 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/5/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key45},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err368];
}
else {
vErrors.push(err368);
}
errors++;
}
}
if(data76.kind !== undefined){
let data125 = data76.kind;
if(!((data125 === "json") || (data125 === "file"))){
const err369 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract/kind",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/5/properties/kind/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.dataContract.anyOf[5].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err369];
}
else {
vErrors.push(err369);
}
errors++;
}
}
}
else {
const err370 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf/5/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err370];
}
else {
vErrors.push(err370);
}
errors++;
}
var _valid6 = _errs321 === errors;
valid46 = valid46 || _valid6;
if(_valid6){
if(props6 !== true){
props6 = true;
}
}
if(!valid46){
const err371 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/dataContract",schemaPath:"#/properties/inputs/additionalProperties/properties/dataContract/anyOf",keyword:"anyOf",params:{},message:"must match a schema in anyOf"};
if(vErrors === null){
vErrors = [err371];
}
else {
vErrors.push(err371);
}
errors++;
}
else {
errors = _errs190;
if(vErrors !== null){
if(_errs190){
vErrors.length = _errs190;
}
else {
vErrors = null;
}
}
}
}
if(data73.meaning !== undefined){
let data126 = data73.meaning;
if(data126 && typeof data126 == "object" && !Array.isArray(data126)){
if(data126.aboutIds === undefined){
const err372 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/required",keyword:"required",params:{missingProperty: "aboutIds"},message:"must have required property '"+"aboutIds"+"'"};
if(vErrors === null){
vErrors = [err372];
}
else {
vErrors.push(err372);
}
errors++;
}
if(data126.role === undefined){
const err373 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/required",keyword:"required",params:{missingProperty: "role"},message:"must have required property '"+"role"+"'"};
if(vErrors === null){
vErrors = [err373];
}
else {
vErrors.push(err373);
}
errors++;
}
for(const key46 in data126){
if(!((key46 === "aboutIds") || (key46 === "role"))){
const err374 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key46},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err374];
}
else {
vErrors.push(err374);
}
errors++;
}
}
if(data126.aboutIds !== undefined){
let data127 = data126.aboutIds;
if(Array.isArray(data127)){
if(data127.length > 256){
const err375 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/maxItems",keyword:"maxItems",params:{limit: 256},message:"must NOT have more than 256 items"};
if(vErrors === null){
vErrors = [err375];
}
else {
vErrors.push(err375);
}
errors++;
}
if(data127.length < 1){
const err376 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err376];
}
else {
vErrors.push(err376);
}
errors++;
}
const len5 = data127.length;
for(let i8=0; i8<len5; i8++){
let data128 = data127[i8];
if(typeof data128 === "string"){
if(func1(data128) > 200){
const err377 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds/" + i8,schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/items/maxLength",keyword:"maxLength",params:{limit: 200},message:"must NOT have more than 200 characters"};
if(vErrors === null){
vErrors = [err377];
}
else {
vErrors.push(err377);
}
errors++;
}
if(func1(data128) < 1){
const err378 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds/" + i8,schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err378];
}
else {
vErrors.push(err378);
}
errors++;
}
}
else {
const err379 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds/" + i8,schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err379];
}
else {
vErrors.push(err379);
}
errors++;
}
}
let i9 = data127.length;
let j3;
if(i9 > 1){
const indices3 = {};
for(;i9--;){
let item3 = data127[i9];
if(typeof item3 !== "string"){
continue;
}
if(typeof indices3[item3] == "number"){
j3 = indices3[item3];
const err380 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/uniqueItems",keyword:"uniqueItems",params:{i: i9, j: j3},message:"must NOT have duplicate items (items ## "+j3+" and "+i9+" are identical)"};
if(vErrors === null){
vErrors = [err380];
}
else {
vErrors.push(err380);
}
errors++;
break;
}
indices3[item3] = i9;
}
}
}
else {
const err381 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/aboutIds",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/aboutIds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err381];
}
else {
vErrors.push(err381);
}
errors++;
}
}
if(data126.role !== undefined){
let data129 = data126.role;
if(!((((data129 === "observation") || (data129 === "estimate")) || (data129 === "measurement")) || (data129 === "context"))){
const err382 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning/role",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/properties/role/enum",keyword:"enum",params:{allowedValues: schema41.properties.inputs.additionalProperties.properties.meaning.properties.role.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err382];
}
else {
vErrors.push(err382);
}
errors++;
}
}
}
else {
const err383 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/meaning",schemaPath:"#/properties/inputs/additionalProperties/properties/meaning/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err383];
}
else {
vErrors.push(err383);
}
errors++;
}
}
}
else {
const err384 = {instancePath:instancePath+"/inputs/" + key23.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/inputs/additionalProperties/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err384];
}
else {
vErrors.push(err384);
}
errors++;
}
}
}
else {
const err385 = {instancePath:instancePath+"/inputs",schemaPath:"#/properties/inputs/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err385];
}
else {
vErrors.push(err385);
}
errors++;
}
}
if(data.when !== undefined){
let data130 = data.when;
if(data130 && typeof data130 == "object" && !Array.isArray(data130)){
if(data130.nodeId === undefined){
const err386 = {instancePath:instancePath+"/when",schemaPath:"#/properties/when/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err386];
}
else {
vErrors.push(err386);
}
errors++;
}
if(data130.status === undefined){
const err387 = {instancePath:instancePath+"/when",schemaPath:"#/properties/when/required",keyword:"required",params:{missingProperty: "status"},message:"must have required property '"+"status"+"'"};
if(vErrors === null){
vErrors = [err387];
}
else {
vErrors.push(err387);
}
errors++;
}
if(data130.nodeId !== undefined){
let data131 = data130.nodeId;
if(typeof data131 === "string"){
if(func1(data131) < 1){
const err388 = {instancePath:instancePath+"/when/nodeId",schemaPath:"#/properties/when/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err388];
}
else {
vErrors.push(err388);
}
errors++;
}
}
else {
const err389 = {instancePath:instancePath+"/when/nodeId",schemaPath:"#/properties/when/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err389];
}
else {
vErrors.push(err389);
}
errors++;
}
}
if(data130.status !== undefined){
let data132 = data130.status;
if(!((((data132 === "VALID") || (data132 === "NOT_FOUND")) || (data132 === "FAULT")) || (data132 === "COMPLETED"))){
const err390 = {instancePath:instancePath+"/when/status",schemaPath:"#/properties/when/properties/status/enum",keyword:"enum",params:{allowedValues: schema41.properties.when.properties.status.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err390];
}
else {
vErrors.push(err390);
}
errors++;
}
}
}
else {
const err391 = {instancePath:instancePath+"/when",schemaPath:"#/properties/when/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err391];
}
else {
vErrors.push(err391);
}
errors++;
}
}
if(data.prerequisites !== undefined){
let data133 = data.prerequisites;
if(data133 && typeof data133 == "object" && !Array.isArray(data133)){
if(data133.anyOf !== undefined){
let data134 = data133.anyOf;
if(Array.isArray(data134)){
const len6 = data134.length;
for(let i10=0; i10<len6; i10++){
let data135 = data134[i10];
if(typeof data135 === "string"){
if(func1(data135) < 1){
const err392 = {instancePath:instancePath+"/prerequisites/anyOf/" + i10,schemaPath:"#/properties/prerequisites/properties/anyOf/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err392];
}
else {
vErrors.push(err392);
}
errors++;
}
}
else {
const err393 = {instancePath:instancePath+"/prerequisites/anyOf/" + i10,schemaPath:"#/properties/prerequisites/properties/anyOf/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err393];
}
else {
vErrors.push(err393);
}
errors++;
}
}
}
else {
const err394 = {instancePath:instancePath+"/prerequisites/anyOf",schemaPath:"#/properties/prerequisites/properties/anyOf/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err394];
}
else {
vErrors.push(err394);
}
errors++;
}
}
}
else {
const err395 = {instancePath:instancePath+"/prerequisites",schemaPath:"#/properties/prerequisites/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err395];
}
else {
vErrors.push(err395);
}
errors++;
}
}
if(data.documentation !== undefined){
let data136 = data.documentation;
if(typeof data136 === "string"){
if(func1(data136) > 64000){
const err396 = {instancePath:instancePath+"/documentation",schemaPath:"#/properties/documentation/maxLength",keyword:"maxLength",params:{limit: 64000},message:"must NOT have more than 64000 characters"};
if(vErrors === null){
vErrors = [err396];
}
else {
vErrors.push(err396);
}
errors++;
}
}
else {
const err397 = {instancePath:instancePath+"/documentation",schemaPath:"#/properties/documentation/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err397];
}
else {
vErrors.push(err397);
}
errors++;
}
}
if(data.justification !== undefined){
let data137 = data.justification;
if(!(data137 && typeof data137 == "object" && !Array.isArray(data137))){
const err398 = {instancePath:instancePath+"/justification",schemaPath:"#/$defs/justification/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err398];
}
else {
vErrors.push(err398);
}
errors++;
}
}
if(data.aboutIds !== undefined){
let data138 = data.aboutIds;
if(Array.isArray(data138)){
if(data138.length < 1){
const err399 = {instancePath:instancePath+"/aboutIds",schemaPath:"#/properties/aboutIds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err399];
}
else {
vErrors.push(err399);
}
errors++;
}
const len7 = data138.length;
for(let i11=0; i11<len7; i11++){
let data139 = data138[i11];
if(typeof data139 === "string"){
if(func1(data139) < 1){
const err400 = {instancePath:instancePath+"/aboutIds/" + i11,schemaPath:"#/properties/aboutIds/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err400];
}
else {
vErrors.push(err400);
}
errors++;
}
}
else {
const err401 = {instancePath:instancePath+"/aboutIds/" + i11,schemaPath:"#/properties/aboutIds/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err401];
}
else {
vErrors.push(err401);
}
errors++;
}
}
let i12 = data138.length;
let j4;
if(i12 > 1){
const indices4 = {};
for(;i12--;){
let item4 = data138[i12];
if(typeof item4 !== "string"){
continue;
}
if(typeof indices4[item4] == "number"){
j4 = indices4[item4];
const err402 = {instancePath:instancePath+"/aboutIds",schemaPath:"#/properties/aboutIds/uniqueItems",keyword:"uniqueItems",params:{i: i12, j: j4},message:"must NOT have duplicate items (items ## "+j4+" and "+i12+" are identical)"};
if(vErrors === null){
vErrors = [err402];
}
else {
vErrors.push(err402);
}
errors++;
break;
}
indices4[item4] = i12;
}
}
}
else {
const err403 = {instancePath:instancePath+"/aboutIds",schemaPath:"#/properties/aboutIds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err403];
}
else {
vErrors.push(err403);
}
errors++;
}
}
if(data.executionScope !== undefined){
let data140 = data.executionScope;
if(!(((data140 === "frame") || (data140 === "per-instance")) || (data140 === "frame-reduce"))){
const err404 = {instancePath:instancePath+"/executionScope",schemaPath:"#/properties/executionScope/enum",keyword:"enum",params:{allowedValues: schema41.properties.executionScope.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err404];
}
else {
vErrors.push(err404);
}
errors++;
}
}
if(data.forEach !== undefined){
let data141 = data.forEach;
if(data141 && typeof data141 == "object" && !Array.isArray(data141)){
if(data141.fromSlot === undefined){
const err405 = {instancePath:instancePath+"/forEach",schemaPath:"#/properties/forEach/required",keyword:"required",params:{missingProperty: "fromSlot"},message:"must have required property '"+"fromSlot"+"'"};
if(vErrors === null){
vErrors = [err405];
}
else {
vErrors.push(err405);
}
errors++;
}
if(data141.itemsPath === undefined){
const err406 = {instancePath:instancePath+"/forEach",schemaPath:"#/properties/forEach/required",keyword:"required",params:{missingProperty: "itemsPath"},message:"must have required property '"+"itemsPath"+"'"};
if(vErrors === null){
vErrors = [err406];
}
else {
vErrors.push(err406);
}
errors++;
}
for(const key47 in data141){
if(!((((((key47 === "fromSlot") || (key47 === "itemsPath")) || (key47 === "idField")) || (key47 === "conditionField")) || (key47 === "isolateFailures")) || (key47 === "skipNonEvaluable"))){
const err407 = {instancePath:instancePath+"/forEach",schemaPath:"#/properties/forEach/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key47},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err407];
}
else {
vErrors.push(err407);
}
errors++;
}
}
if(data141.fromSlot !== undefined){
let data142 = data141.fromSlot;
if(typeof data142 === "string"){
if(func1(data142) < 1){
const err408 = {instancePath:instancePath+"/forEach/fromSlot",schemaPath:"#/properties/forEach/properties/fromSlot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err408];
}
else {
vErrors.push(err408);
}
errors++;
}
}
else {
const err409 = {instancePath:instancePath+"/forEach/fromSlot",schemaPath:"#/properties/forEach/properties/fromSlot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err409];
}
else {
vErrors.push(err409);
}
errors++;
}
}
if(data141.itemsPath !== undefined){
let data143 = data141.itemsPath;
if(typeof data143 === "string"){
if(func1(data143) < 1){
const err410 = {instancePath:instancePath+"/forEach/itemsPath",schemaPath:"#/properties/forEach/properties/itemsPath/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err410];
}
else {
vErrors.push(err410);
}
errors++;
}
}
else {
const err411 = {instancePath:instancePath+"/forEach/itemsPath",schemaPath:"#/properties/forEach/properties/itemsPath/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err411];
}
else {
vErrors.push(err411);
}
errors++;
}
}
if(data141.idField !== undefined){
let data144 = data141.idField;
if(typeof data144 === "string"){
if(func1(data144) < 1){
const err412 = {instancePath:instancePath+"/forEach/idField",schemaPath:"#/properties/forEach/properties/idField/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err412];
}
else {
vErrors.push(err412);
}
errors++;
}
}
else {
const err413 = {instancePath:instancePath+"/forEach/idField",schemaPath:"#/properties/forEach/properties/idField/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err413];
}
else {
vErrors.push(err413);
}
errors++;
}
}
if(data141.conditionField !== undefined){
let data145 = data141.conditionField;
if(typeof data145 === "string"){
if(func1(data145) < 1){
const err414 = {instancePath:instancePath+"/forEach/conditionField",schemaPath:"#/properties/forEach/properties/conditionField/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err414];
}
else {
vErrors.push(err414);
}
errors++;
}
}
else {
const err415 = {instancePath:instancePath+"/forEach/conditionField",schemaPath:"#/properties/forEach/properties/conditionField/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err415];
}
else {
vErrors.push(err415);
}
errors++;
}
}
if(data141.isolateFailures !== undefined){
if(typeof data141.isolateFailures !== "boolean"){
const err416 = {instancePath:instancePath+"/forEach/isolateFailures",schemaPath:"#/properties/forEach/properties/isolateFailures/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err416];
}
else {
vErrors.push(err416);
}
errors++;
}
}
if(data141.skipNonEvaluable !== undefined){
if(typeof data141.skipNonEvaluable !== "boolean"){
const err417 = {instancePath:instancePath+"/forEach/skipNonEvaluable",schemaPath:"#/properties/forEach/properties/skipNonEvaluable/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err417];
}
else {
vErrors.push(err417);
}
errors++;
}
}
}
else {
const err418 = {instancePath:instancePath+"/forEach",schemaPath:"#/properties/forEach/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err418];
}
else {
vErrors.push(err418);
}
errors++;
}
}
if(data.disabled !== undefined){
if(typeof data.disabled !== "boolean"){
const err419 = {instancePath:instancePath+"/disabled",schemaPath:"#/properties/disabled/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err419];
}
else {
vErrors.push(err419);
}
errors++;
}
}
}
else {
const err420 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err420];
}
else {
vErrors.push(err420);
}
errors++;
}
validate27.errors = vErrors;
return errors === 0;
}
validate27.evaluated = {"props":{"id":true,"title":true,"parentId":true,"code":true,"nativePlan":true,"executionBackend":true,"parameters":true,"expected_outputs":true,"inputs":true,"when":true,"prerequisites":true,"documentation":true,"justification":true,"aboutIds":true,"executionScope":true,"forEach":true,"disabled":true},"dynamicProps":false,"dynamicItems":false};


function validate20(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate20.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.id === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.execution === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "execution"},message:"must have required property '"+"execution"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.classificationSpec === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "classificationSpec"},message:"must have required property '"+"classificationSpec"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data.operatorGraph === undefined){
const err3 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "operatorGraph"},message:"must have required property '"+"operatorGraph"+"'"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if(data.metricBindings === undefined){
const err4 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "metricBindings"},message:"must have required property '"+"metricBindings"+"'"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(data.id !== undefined){
let data0 = data.id;
if(typeof data0 === "string"){
if(func1(data0) < 1){
const err5 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/id",schemaPath:"#/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.version !== undefined){
let data1 = data.version;
if((!(typeof data1 == "number")) && (typeof data1 !== "string")){
const err7 = {instancePath:instancePath+"/version",schemaPath:"#/properties/version/type",keyword:"type",params:{type: schema31.properties.version.type},message:"must be number,string"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.execution !== undefined){
let data2 = data.execution;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if(data2.unit === undefined){
const err8 = {instancePath:instancePath+"/execution",schemaPath:"#/properties/execution/required",keyword:"required",params:{missingProperty: "unit"},message:"must have required property '"+"unit"+"'"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
if(data2.inputSlots === undefined){
const err9 = {instancePath:instancePath+"/execution",schemaPath:"#/properties/execution/required",keyword:"required",params:{missingProperty: "inputSlots"},message:"must have required property '"+"inputSlots"+"'"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
if(data2.unit !== undefined){
if("workpiece" !== data2.unit){
const err10 = {instancePath:instancePath+"/execution/unit",schemaPath:"#/properties/execution/properties/unit/const",keyword:"const",params:{allowedValue: "workpiece"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data2.dataContracts !== undefined){
let data4 = data2.dataContracts;
if(!((data4 === "required") || (data4 === "legacy"))){
const err11 = {instancePath:instancePath+"/execution/dataContracts",schemaPath:"#/properties/execution/properties/dataContracts/enum",keyword:"enum",params:{allowedValues: schema31.properties.execution.properties.dataContracts.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data2.multiplicity !== undefined){
let data5 = data2.multiplicity;
if(data5 && typeof data5 == "object" && !Array.isArray(data5)){
if(data5.mode === undefined){
const err12 = {instancePath:instancePath+"/execution/multiplicity",schemaPath:"#/properties/execution/properties/multiplicity/required",keyword:"required",params:{missingProperty: "mode"},message:"must have required property '"+"mode"+"'"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
for(const key0 in data5){
if(!(func2.call(schema31.properties.execution.properties.multiplicity.properties, key0))){
const err13 = {instancePath:instancePath+"/execution/multiplicity",schemaPath:"#/properties/execution/properties/multiplicity/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data5.mode !== undefined){
let data6 = data5.mode;
if(!(((data6 === "single") || (data6 === "tray-grid")) || (data6 === "dynamic-multi"))){
const err14 = {instancePath:instancePath+"/execution/multiplicity/mode",schemaPath:"#/properties/execution/properties/multiplicity/properties/mode/enum",keyword:"enum",params:{allowedValues: schema31.properties.execution.properties.multiplicity.properties.mode.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
if(data5.rows !== undefined){
let data7 = data5.rows;
if(!((typeof data7 == "number") && (!(data7 % 1) && !isNaN(data7)))){
const err15 = {instancePath:instancePath+"/execution/multiplicity/rows",schemaPath:"#/properties/execution/properties/multiplicity/properties/rows/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(typeof data7 == "number"){
if(data7 < 1 || isNaN(data7)){
const err16 = {instancePath:instancePath+"/execution/multiplicity/rows",schemaPath:"#/properties/execution/properties/multiplicity/properties/rows/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
}
if(data5.cols !== undefined){
let data8 = data5.cols;
if(!((typeof data8 == "number") && (!(data8 % 1) && !isNaN(data8)))){
const err17 = {instancePath:instancePath+"/execution/multiplicity/cols",schemaPath:"#/properties/execution/properties/multiplicity/properties/cols/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
if(typeof data8 == "number"){
if(data8 < 1 || isNaN(data8)){
const err18 = {instancePath:instancePath+"/execution/multiplicity/cols",schemaPath:"#/properties/execution/properties/multiplicity/properties/cols/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
}
if(data5.slotOrder !== undefined){
let data9 = data5.slotOrder;
if(!(((data9 === "row-major") || (data9 === "col-major")) || (data9 === "custom"))){
const err19 = {instancePath:instancePath+"/execution/multiplicity/slotOrder",schemaPath:"#/properties/execution/properties/multiplicity/properties/slotOrder/enum",keyword:"enum",params:{allowedValues: schema31.properties.execution.properties.multiplicity.properties.slotOrder.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data5.allowEmptySlots !== undefined){
if(typeof data5.allowEmptySlots !== "boolean"){
const err20 = {instancePath:instancePath+"/execution/multiplicity/allowEmptySlots",schemaPath:"#/properties/execution/properties/multiplicity/properties/allowEmptySlots/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
if(data5.ordering !== undefined){
let data11 = data5.ordering;
if(!((((data11 === "reading-order") || (data11 === "downstream-first")) || (data11 === "score-desc")) || (data11 === "area-desc"))){
const err21 = {instancePath:instancePath+"/execution/multiplicity/ordering",schemaPath:"#/properties/execution/properties/multiplicity/properties/ordering/enum",keyword:"enum",params:{allowedValues: schema31.properties.execution.properties.multiplicity.properties.ordering.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
if(data5.borderOrOverlapPolicy !== undefined){
let data12 = data5.borderOrOverlapPolicy;
if(!(((data12 === "exclude-from-yield") || (data12 === "unknown")) || (data12 === "ng"))){
const err22 = {instancePath:instancePath+"/execution/multiplicity/borderOrOverlapPolicy",schemaPath:"#/properties/execution/properties/multiplicity/properties/borderOrOverlapPolicy/enum",keyword:"enum",params:{allowedValues: schema31.properties.execution.properties.multiplicity.properties.borderOrOverlapPolicy.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
if(data5.emitPose !== undefined){
if(typeof data5.emitPose !== "boolean"){
const err23 = {instancePath:instancePath+"/execution/multiplicity/emitPose",schemaPath:"#/properties/execution/properties/multiplicity/properties/emitPose/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data5.conveyorTracking !== undefined){
if(typeof data5.conveyorTracking !== "boolean"){
const err24 = {instancePath:instancePath+"/execution/multiplicity/conveyorTracking",schemaPath:"#/properties/execution/properties/multiplicity/properties/conveyorTracking/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
if(data5.isolateInstanceFailures !== undefined){
if(typeof data5.isolateInstanceFailures !== "boolean"){
const err25 = {instancePath:instancePath+"/execution/multiplicity/isolateInstanceFailures",schemaPath:"#/properties/execution/properties/multiplicity/properties/isolateInstanceFailures/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data5.maxInstancesPerFrame !== undefined){
let data16 = data5.maxInstancesPerFrame;
if(!((typeof data16 == "number") && (!(data16 % 1) && !isNaN(data16)))){
const err26 = {instancePath:instancePath+"/execution/multiplicity/maxInstancesPerFrame",schemaPath:"#/properties/execution/properties/multiplicity/properties/maxInstancesPerFrame/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
if(typeof data16 == "number"){
if(data16 < 1 || isNaN(data16)){
const err27 = {instancePath:instancePath+"/execution/multiplicity/maxInstancesPerFrame",schemaPath:"#/properties/execution/properties/multiplicity/properties/maxInstancesPerFrame/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
}
}
else {
const err28 = {instancePath:instancePath+"/execution/multiplicity",schemaPath:"#/properties/execution/properties/multiplicity/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
if(data2.timingRequirement !== undefined){
let data17 = data2.timingRequirement;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.maxUnitMs === undefined){
const err29 = {instancePath:instancePath+"/execution/timingRequirement",schemaPath:"#/properties/execution/properties/timingRequirement/required",keyword:"required",params:{missingProperty: "maxUnitMs"},message:"must have required property '"+"maxUnitMs"+"'"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
if(data17.provenance === undefined){
const err30 = {instancePath:instancePath+"/execution/timingRequirement",schemaPath:"#/properties/execution/properties/timingRequirement/required",keyword:"required",params:{missingProperty: "provenance"},message:"must have required property '"+"provenance"+"'"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
if(data17.maxUnitMs !== undefined){
let data18 = data17.maxUnitMs;
if(typeof data18 == "number"){
if(data18 <= 0 || isNaN(data18)){
const err31 = {instancePath:instancePath+"/execution/timingRequirement/maxUnitMs",schemaPath:"#/properties/execution/properties/timingRequirement/properties/maxUnitMs/exclusiveMinimum",keyword:"exclusiveMinimum",params:{comparison: ">", limit: 0},message:"must be > 0"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
else {
const err32 = {instancePath:instancePath+"/execution/timingRequirement/maxUnitMs",schemaPath:"#/properties/execution/properties/timingRequirement/properties/maxUnitMs/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
if(data17.provenance !== undefined){
let data19 = data17.provenance;
if(data19 && typeof data19 == "object" && !Array.isArray(data19)){
if(data19.type === undefined){
const err33 = {instancePath:instancePath+"/execution/timingRequirement/provenance",schemaPath:"#/$defs/provenance/required",keyword:"required",params:{missingProperty: "type"},message:"must have required property '"+"type"+"'"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
if(data19.ref === undefined){
const err34 = {instancePath:instancePath+"/execution/timingRequirement/provenance",schemaPath:"#/$defs/provenance/required",keyword:"required",params:{missingProperty: "ref"},message:"must have required property '"+"ref"+"'"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
if(data19.status === undefined){
const err35 = {instancePath:instancePath+"/execution/timingRequirement/provenance",schemaPath:"#/$defs/provenance/required",keyword:"required",params:{missingProperty: "status"},message:"must have required property '"+"status"+"'"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
if(data19.type !== undefined){
let data20 = data19.type;
if(!(((data20 === "human") || (data20 === "document")) || (data20 === "agent-inference"))){
const err36 = {instancePath:instancePath+"/execution/timingRequirement/provenance/type",schemaPath:"#/$defs/provenance/properties/type/enum",keyword:"enum",params:{allowedValues: schema32.properties.type.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
}
if(data19.ref !== undefined){
let data21 = data19.ref;
if(typeof data21 === "string"){
if(func1(data21) < 1){
const err37 = {instancePath:instancePath+"/execution/timingRequirement/provenance/ref",schemaPath:"#/$defs/provenance/properties/ref/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
else {
const err38 = {instancePath:instancePath+"/execution/timingRequirement/provenance/ref",schemaPath:"#/$defs/provenance/properties/ref/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
if(data19.status !== undefined){
let data22 = data19.status;
if(!((data22 === "confirmed") || (data22 === "inferred"))){
const err39 = {instancePath:instancePath+"/execution/timingRequirement/provenance/status",schemaPath:"#/$defs/provenance/properties/status/enum",keyword:"enum",params:{allowedValues: schema32.properties.status.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
if(data19.authorization !== undefined){
let data23 = data19.authorization;
if(typeof data23 === "string"){
if(func1(data23) < 1){
const err40 = {instancePath:instancePath+"/execution/timingRequirement/provenance/authorization",schemaPath:"#/$defs/provenance/properties/authorization/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
}
else {
const err41 = {instancePath:instancePath+"/execution/timingRequirement/provenance/authorization",schemaPath:"#/$defs/provenance/properties/authorization/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
}
else {
const err42 = {instancePath:instancePath+"/execution/timingRequirement/provenance",schemaPath:"#/$defs/provenance/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
}
else {
const err43 = {instancePath:instancePath+"/execution/timingRequirement",schemaPath:"#/properties/execution/properties/timingRequirement/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
if(data2.referenceInputs !== undefined){
let data24 = data2.referenceInputs;
if(data24 && typeof data24 == "object" && !Array.isArray(data24)){
for(const key1 in data24){
let data25 = data24[key1];
if(typeof data25 === "string"){
if(func1(data25) < 1){
const err44 = {instancePath:instancePath+"/execution/referenceInputs/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/referenceInputs/additionalProperties/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
else {
const err45 = {instancePath:instancePath+"/execution/referenceInputs/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/referenceInputs/additionalProperties/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
}
else {
const err46 = {instancePath:instancePath+"/execution/referenceInputs",schemaPath:"#/properties/execution/properties/referenceInputs/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
if(data2.inputSlots !== undefined){
let data26 = data2.inputSlots;
if(Array.isArray(data26)){
if(data26.length < 1){
const err47 = {instancePath:instancePath+"/execution/inputSlots",schemaPath:"#/properties/execution/properties/inputSlots/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
const len0 = data26.length;
for(let i0=0; i0<len0; i0++){
let data27 = data26[i0];
if(data27 && typeof data27 == "object" && !Array.isArray(data27)){
if(data27.id === undefined){
const err48 = {instancePath:instancePath+"/execution/inputSlots/" + i0,schemaPath:"#/properties/execution/properties/inputSlots/items/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
if(data27.required === undefined){
const err49 = {instancePath:instancePath+"/execution/inputSlots/" + i0,schemaPath:"#/properties/execution/properties/inputSlots/items/required",keyword:"required",params:{missingProperty: "required"},message:"must have required property '"+"required"+"'"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
if(data27.id !== undefined){
let data28 = data27.id;
if(typeof data28 === "string"){
if(func1(data28) < 1){
const err50 = {instancePath:instancePath+"/execution/inputSlots/" + i0+"/id",schemaPath:"#/properties/execution/properties/inputSlots/items/properties/id/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
}
else {
const err51 = {instancePath:instancePath+"/execution/inputSlots/" + i0+"/id",schemaPath:"#/properties/execution/properties/inputSlots/items/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
}
if(data27.required !== undefined){
if(typeof data27.required !== "boolean"){
const err52 = {instancePath:instancePath+"/execution/inputSlots/" + i0+"/required",schemaPath:"#/properties/execution/properties/inputSlots/items/properties/required/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
}
}
else {
const err53 = {instancePath:instancePath+"/execution/inputSlots/" + i0,schemaPath:"#/properties/execution/properties/inputSlots/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
}
else {
const err54 = {instancePath:instancePath+"/execution/inputSlots",schemaPath:"#/properties/execution/properties/inputSlots/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
}
if(data2.resourceInputs !== undefined){
let data30 = data2.resourceInputs;
if(data30 && typeof data30 == "object" && !Array.isArray(data30)){
for(const key2 in data30){
let data31 = data30[key2];
if(data31 && typeof data31 == "object" && !Array.isArray(data31)){
if(data31.sha256 === undefined){
const err55 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/required",keyword:"required",params:{missingProperty: "sha256"},message:"must have required property '"+"sha256"+"'"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
if(data31.size === undefined){
const err56 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/required",keyword:"required",params:{missingProperty: "size"},message:"must have required property '"+"size"+"'"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
if(data31.name === undefined){
const err57 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
for(const key3 in data31){
if(!(((key3 === "sha256") || (key3 === "size")) || (key3 === "name"))){
const err58 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
}
if(data31.sha256 !== undefined){
let data32 = data31.sha256;
if(typeof data32 === "string"){
if(!pattern4.test(data32)){
const err59 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/sha256",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/sha256/pattern",keyword:"pattern",params:{pattern: "^[a-f0-9]{64}$"},message:"must match pattern \""+"^[a-f0-9]{64}$"+"\""};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
}
else {
const err60 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/sha256",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/sha256/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
}
if(data31.size !== undefined){
let data33 = data31.size;
if(!((typeof data33 == "number") && (!(data33 % 1) && !isNaN(data33)))){
const err61 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/size",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/size/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
if(typeof data33 == "number"){
if(data33 > 67108864 || isNaN(data33)){
const err62 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/size",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/size/maximum",keyword:"maximum",params:{comparison: "<=", limit: 67108864},message:"must be <= 67108864"};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
if(data33 < 1 || isNaN(data33)){
const err63 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/size",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/size/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
}
}
if(data31.name !== undefined){
let data34 = data31.name;
if(typeof data34 === "string"){
if(func1(data34) > 300){
const err64 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/name",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/name/maxLength",keyword:"maxLength",params:{limit: 300},message:"must NOT have more than 300 characters"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
}
if(func1(data34) < 1){
const err65 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/name",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/name/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
}
else {
const err66 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/name",schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/properties/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
}
}
else {
const err67 = {instancePath:instancePath+"/execution/resourceInputs/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/execution/properties/resourceInputs/additionalProperties/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
}
}
else {
const err68 = {instancePath:instancePath+"/execution/resourceInputs",schemaPath:"#/properties/execution/properties/resourceInputs/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
}
}
else {
const err69 = {instancePath:instancePath+"/execution",schemaPath:"#/properties/execution/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
}
if(data.classificationSpec !== undefined){
if(!(validate21(data.classificationSpec, {instancePath:instancePath+"/classificationSpec",parentData:data,parentDataProperty:"classificationSpec",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate21.errors : vErrors.concat(validate21.errors);
errors = vErrors.length;
}
}
if(data.operatorGraph !== undefined){
let data36 = data.operatorGraph;
if(data36 && typeof data36 == "object" && !Array.isArray(data36)){
if(data36.nodes === undefined){
const err70 = {instancePath:instancePath+"/operatorGraph",schemaPath:"#/properties/operatorGraph/required",keyword:"required",params:{missingProperty: "nodes"},message:"must have required property '"+"nodes"+"'"};
if(vErrors === null){
vErrors = [err70];
}
else {
vErrors.push(err70);
}
errors++;
}
if(data36.edges === undefined){
const err71 = {instancePath:instancePath+"/operatorGraph",schemaPath:"#/properties/operatorGraph/required",keyword:"required",params:{missingProperty: "edges"},message:"must have required property '"+"edges"+"'"};
if(vErrors === null){
vErrors = [err71];
}
else {
vErrors.push(err71);
}
errors++;
}
if(data36.nodes !== undefined){
let data37 = data36.nodes;
if(Array.isArray(data37)){
if(data37.length < 1){
const err72 = {instancePath:instancePath+"/operatorGraph/nodes",schemaPath:"#/properties/operatorGraph/properties/nodes/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err72];
}
else {
vErrors.push(err72);
}
errors++;
}
const len1 = data37.length;
for(let i1=0; i1<len1; i1++){
if(!(validate27(data37[i1], {instancePath:instancePath+"/operatorGraph/nodes/" + i1,parentData:data37,parentDataProperty:i1,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate27.errors : vErrors.concat(validate27.errors);
errors = vErrors.length;
}
}
}
else {
const err73 = {instancePath:instancePath+"/operatorGraph/nodes",schemaPath:"#/properties/operatorGraph/properties/nodes/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err73];
}
else {
vErrors.push(err73);
}
errors++;
}
}
if(data36.edges !== undefined){
let data39 = data36.edges;
if(Array.isArray(data39)){
const len2 = data39.length;
for(let i2=0; i2<len2; i2++){
let data40 = data39[i2];
if(data40 && typeof data40 == "object" && !Array.isArray(data40)){
if(data40.from === undefined){
const err74 = {instancePath:instancePath+"/operatorGraph/edges/" + i2,schemaPath:"#/properties/operatorGraph/properties/edges/items/required",keyword:"required",params:{missingProperty: "from"},message:"must have required property '"+"from"+"'"};
if(vErrors === null){
vErrors = [err74];
}
else {
vErrors.push(err74);
}
errors++;
}
if(data40.to === undefined){
const err75 = {instancePath:instancePath+"/operatorGraph/edges/" + i2,schemaPath:"#/properties/operatorGraph/properties/edges/items/required",keyword:"required",params:{missingProperty: "to"},message:"must have required property '"+"to"+"'"};
if(vErrors === null){
vErrors = [err75];
}
else {
vErrors.push(err75);
}
errors++;
}
if(data40.from !== undefined){
let data41 = data40.from;
if(typeof data41 === "string"){
if(func1(data41) < 1){
const err76 = {instancePath:instancePath+"/operatorGraph/edges/" + i2+"/from",schemaPath:"#/properties/operatorGraph/properties/edges/items/properties/from/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err76];
}
else {
vErrors.push(err76);
}
errors++;
}
}
else {
const err77 = {instancePath:instancePath+"/operatorGraph/edges/" + i2+"/from",schemaPath:"#/properties/operatorGraph/properties/edges/items/properties/from/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err77];
}
else {
vErrors.push(err77);
}
errors++;
}
}
if(data40.to !== undefined){
let data42 = data40.to;
if(typeof data42 === "string"){
if(func1(data42) < 1){
const err78 = {instancePath:instancePath+"/operatorGraph/edges/" + i2+"/to",schemaPath:"#/properties/operatorGraph/properties/edges/items/properties/to/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err78];
}
else {
vErrors.push(err78);
}
errors++;
}
}
else {
const err79 = {instancePath:instancePath+"/operatorGraph/edges/" + i2+"/to",schemaPath:"#/properties/operatorGraph/properties/edges/items/properties/to/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err79];
}
else {
vErrors.push(err79);
}
errors++;
}
}
}
else {
const err80 = {instancePath:instancePath+"/operatorGraph/edges/" + i2,schemaPath:"#/properties/operatorGraph/properties/edges/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err80];
}
else {
vErrors.push(err80);
}
errors++;
}
}
}
else {
const err81 = {instancePath:instancePath+"/operatorGraph/edges",schemaPath:"#/properties/operatorGraph/properties/edges/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err81];
}
else {
vErrors.push(err81);
}
errors++;
}
}
}
else {
const err82 = {instancePath:instancePath+"/operatorGraph",schemaPath:"#/properties/operatorGraph/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err82];
}
else {
vErrors.push(err82);
}
errors++;
}
}
if(data.metricBindings !== undefined){
let data43 = data.metricBindings;
if(Array.isArray(data43)){
const len3 = data43.length;
for(let i3=0; i3<len3; i3++){
let data44 = data43[i3];
if(data44 && typeof data44 == "object" && !Array.isArray(data44)){
if(data44.metric === undefined){
const err83 = {instancePath:instancePath+"/metricBindings/" + i3,schemaPath:"#/properties/metricBindings/items/required",keyword:"required",params:{missingProperty: "metric"},message:"must have required property '"+"metric"+"'"};
if(vErrors === null){
vErrors = [err83];
}
else {
vErrors.push(err83);
}
errors++;
}
if(data44.nodeId === undefined){
const err84 = {instancePath:instancePath+"/metricBindings/" + i3,schemaPath:"#/properties/metricBindings/items/required",keyword:"required",params:{missingProperty: "nodeId"},message:"must have required property '"+"nodeId"+"'"};
if(vErrors === null){
vErrors = [err84];
}
else {
vErrors.push(err84);
}
errors++;
}
if(data44.path === undefined){
const err85 = {instancePath:instancePath+"/metricBindings/" + i3,schemaPath:"#/properties/metricBindings/items/required",keyword:"required",params:{missingProperty: "path"},message:"must have required property '"+"path"+"'"};
if(vErrors === null){
vErrors = [err85];
}
else {
vErrors.push(err85);
}
errors++;
}
if(data44.metric !== undefined){
let data45 = data44.metric;
if(typeof data45 === "string"){
if(func1(data45) < 1){
const err86 = {instancePath:instancePath+"/metricBindings/" + i3+"/metric",schemaPath:"#/properties/metricBindings/items/properties/metric/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err86];
}
else {
vErrors.push(err86);
}
errors++;
}
}
else {
const err87 = {instancePath:instancePath+"/metricBindings/" + i3+"/metric",schemaPath:"#/properties/metricBindings/items/properties/metric/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err87];
}
else {
vErrors.push(err87);
}
errors++;
}
}
if(data44.nodeId !== undefined){
let data46 = data44.nodeId;
if(typeof data46 === "string"){
if(func1(data46) < 1){
const err88 = {instancePath:instancePath+"/metricBindings/" + i3+"/nodeId",schemaPath:"#/properties/metricBindings/items/properties/nodeId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err88];
}
else {
vErrors.push(err88);
}
errors++;
}
}
else {
const err89 = {instancePath:instancePath+"/metricBindings/" + i3+"/nodeId",schemaPath:"#/properties/metricBindings/items/properties/nodeId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err89];
}
else {
vErrors.push(err89);
}
errors++;
}
}
if(data44.path !== undefined){
let data47 = data44.path;
if(typeof data47 === "string"){
if(func1(data47) < 1){
const err90 = {instancePath:instancePath+"/metricBindings/" + i3+"/path",schemaPath:"#/properties/metricBindings/items/properties/path/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err90];
}
else {
vErrors.push(err90);
}
errors++;
}
}
else {
const err91 = {instancePath:instancePath+"/metricBindings/" + i3+"/path",schemaPath:"#/properties/metricBindings/items/properties/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err91];
}
else {
vErrors.push(err91);
}
errors++;
}
}
if(data44.quantityId !== undefined){
let data48 = data44.quantityId;
if(typeof data48 === "string"){
if(func1(data48) < 1){
const err92 = {instancePath:instancePath+"/metricBindings/" + i3+"/quantityId",schemaPath:"#/properties/metricBindings/items/properties/quantityId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err92];
}
else {
vErrors.push(err92);
}
errors++;
}
}
else {
const err93 = {instancePath:instancePath+"/metricBindings/" + i3+"/quantityId",schemaPath:"#/properties/metricBindings/items/properties/quantityId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err93];
}
else {
vErrors.push(err93);
}
errors++;
}
}
}
else {
const err94 = {instancePath:instancePath+"/metricBindings/" + i3,schemaPath:"#/properties/metricBindings/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err94];
}
else {
vErrors.push(err94);
}
errors++;
}
}
}
else {
const err95 = {instancePath:instancePath+"/metricBindings",schemaPath:"#/properties/metricBindings/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err95];
}
else {
vErrors.push(err95);
}
errors++;
}
}
if(data.understanding !== undefined){
let data49 = data.understanding;
if(data49 && typeof data49 == "object" && !Array.isArray(data49)){
if(data49.revision === undefined){
const err96 = {instancePath:instancePath+"/understanding",schemaPath:"#/properties/understanding/required",keyword:"required",params:{missingProperty: "revision"},message:"must have required property '"+"revision"+"'"};
if(vErrors === null){
vErrors = [err96];
}
else {
vErrors.push(err96);
}
errors++;
}
if(data49.fingerprint === undefined){
const err97 = {instancePath:instancePath+"/understanding",schemaPath:"#/properties/understanding/required",keyword:"required",params:{missingProperty: "fingerprint"},message:"must have required property '"+"fingerprint"+"'"};
if(vErrors === null){
vErrors = [err97];
}
else {
vErrors.push(err97);
}
errors++;
}
if(data49.aboutIds === undefined){
const err98 = {instancePath:instancePath+"/understanding",schemaPath:"#/properties/understanding/required",keyword:"required",params:{missingProperty: "aboutIds"},message:"must have required property '"+"aboutIds"+"'"};
if(vErrors === null){
vErrors = [err98];
}
else {
vErrors.push(err98);
}
errors++;
}
for(const key4 in data49){
if(!(((key4 === "revision") || (key4 === "fingerprint")) || (key4 === "aboutIds"))){
const err99 = {instancePath:instancePath+"/understanding",schemaPath:"#/properties/understanding/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key4},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err99];
}
else {
vErrors.push(err99);
}
errors++;
}
}
if(data49.revision !== undefined){
let data50 = data49.revision;
if(!((typeof data50 == "number") && (!(data50 % 1) && !isNaN(data50)))){
const err100 = {instancePath:instancePath+"/understanding/revision",schemaPath:"#/properties/understanding/properties/revision/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err100];
}
else {
vErrors.push(err100);
}
errors++;
}
if(typeof data50 == "number"){
if(data50 < 1 || isNaN(data50)){
const err101 = {instancePath:instancePath+"/understanding/revision",schemaPath:"#/properties/understanding/properties/revision/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err101];
}
else {
vErrors.push(err101);
}
errors++;
}
}
}
if(data49.fingerprint !== undefined){
let data51 = data49.fingerprint;
if(typeof data51 === "string"){
if(func1(data51) > 200){
const err102 = {instancePath:instancePath+"/understanding/fingerprint",schemaPath:"#/properties/understanding/properties/fingerprint/maxLength",keyword:"maxLength",params:{limit: 200},message:"must NOT have more than 200 characters"};
if(vErrors === null){
vErrors = [err102];
}
else {
vErrors.push(err102);
}
errors++;
}
if(func1(data51) < 1){
const err103 = {instancePath:instancePath+"/understanding/fingerprint",schemaPath:"#/properties/understanding/properties/fingerprint/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err103];
}
else {
vErrors.push(err103);
}
errors++;
}
}
else {
const err104 = {instancePath:instancePath+"/understanding/fingerprint",schemaPath:"#/properties/understanding/properties/fingerprint/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err104];
}
else {
vErrors.push(err104);
}
errors++;
}
}
if(data49.aboutIds !== undefined){
let data52 = data49.aboutIds;
if(Array.isArray(data52)){
if(data52.length > 256){
const err105 = {instancePath:instancePath+"/understanding/aboutIds",schemaPath:"#/properties/understanding/properties/aboutIds/maxItems",keyword:"maxItems",params:{limit: 256},message:"must NOT have more than 256 items"};
if(vErrors === null){
vErrors = [err105];
}
else {
vErrors.push(err105);
}
errors++;
}
if(data52.length < 1){
const err106 = {instancePath:instancePath+"/understanding/aboutIds",schemaPath:"#/properties/understanding/properties/aboutIds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err106];
}
else {
vErrors.push(err106);
}
errors++;
}
const len4 = data52.length;
for(let i4=0; i4<len4; i4++){
let data53 = data52[i4];
if(typeof data53 === "string"){
if(func1(data53) > 200){
const err107 = {instancePath:instancePath+"/understanding/aboutIds/" + i4,schemaPath:"#/properties/understanding/properties/aboutIds/items/maxLength",keyword:"maxLength",params:{limit: 200},message:"must NOT have more than 200 characters"};
if(vErrors === null){
vErrors = [err107];
}
else {
vErrors.push(err107);
}
errors++;
}
if(func1(data53) < 1){
const err108 = {instancePath:instancePath+"/understanding/aboutIds/" + i4,schemaPath:"#/properties/understanding/properties/aboutIds/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err108];
}
else {
vErrors.push(err108);
}
errors++;
}
}
else {
const err109 = {instancePath:instancePath+"/understanding/aboutIds/" + i4,schemaPath:"#/properties/understanding/properties/aboutIds/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err109];
}
else {
vErrors.push(err109);
}
errors++;
}
}
let i5 = data52.length;
let j0;
if(i5 > 1){
const indices0 = {};
for(;i5--;){
let item0 = data52[i5];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err110 = {instancePath:instancePath+"/understanding/aboutIds",schemaPath:"#/properties/understanding/properties/aboutIds/uniqueItems",keyword:"uniqueItems",params:{i: i5, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i5+" are identical)"};
if(vErrors === null){
vErrors = [err110];
}
else {
vErrors.push(err110);
}
errors++;
break;
}
indices0[item0] = i5;
}
}
}
else {
const err111 = {instancePath:instancePath+"/understanding/aboutIds",schemaPath:"#/properties/understanding/properties/aboutIds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err111];
}
else {
vErrors.push(err111);
}
errors++;
}
}
}
else {
const err112 = {instancePath:instancePath+"/understanding",schemaPath:"#/properties/understanding/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err112];
}
else {
vErrors.push(err112);
}
errors++;
}
}
}
else {
const err113 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err113];
}
else {
vErrors.push(err113);
}
errors++;
}
validate20.errors = vErrors;
return errors === 0;
}
validate20.evaluated = {"props":{"id":true,"version":true,"execution":true,"classificationSpec":true,"operatorGraph":true,"metricBindings":true,"understanding":true},"dynamicProps":false,"dynamicItems":false};

