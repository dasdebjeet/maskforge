import type { AnnotationClass, AnnotationInstance } from "../datasets/types";
import { importAnnotationFile } from "./annotationFormats";
import { ensureUniqueClassColors } from "./classColors";
import { getVectorBounds, validateVectorAnnotation, type VectorAnnotation, type VectorGeometry, type VectorPoint } from "./vectorGeometry";

export type DatasetFormat = "maskforge" | "csv" | "yolo-detection" | "yolo-segmentation" | "coco" | "pascal-voc" | "labelme" | "cvat" | "supervisely";
export type DatasetImage = { id:string; name:string; width:number; height:number; mimeType:string; original:Blob; bundle:{annotations:VectorAnnotation[];classes:AnnotationClass[];instances:AnnotationInstance[]} };
export type ImportedDatasetItem = { imageName:string; width:number; height:number; sourceHash?:string; original?:Blob; split?:"train"|"validation"|"test"; bundle:{annotations:VectorAnnotation[];classes:AnnotationClass[];instances:AnnotationInstance[]} };
type ZipEntry = { name:string; data:Uint8Array };
const encoder = new TextEncoder();
const blobPart = (bytes:Uint8Array):ArrayBuffer => bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
const decoder = new TextDecoder();
const safe = (value:string) => value.replace(/\\/g,"/").split("/").filter(part=>part && part!=="." && part!=="..").join("/");
const stem = (name:string) => name.replace(/\.[^.]+$/,"");
const baseName = (name:string) => name.replace(/\\/g,"/").split("/").pop() || name;
const json = (value:unknown) => JSON.stringify(value,null,2);
async function sha256Bytes(bytes:Uint8Array):Promise<string>{const digest=await crypto.subtle.digest("SHA-256",blobPart(bytes));return Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,"0")).join("");}
export async function hashBlob(blob:Blob):Promise<string>{return sha256Bytes(new Uint8Array(await blob.arrayBuffer()));}
const textEntry = (name:string,value:string):ZipEntry => ({name,data:encoder.encode(value)});
const xml = (value:string) => value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
const bounds = (g:VectorGeometry) => getVectorBounds(g);
const polygon = (g:VectorGeometry,steps=64):VectorPoint[] => {
  if(g.type==="polygon") return g.points;
  if(g.type==="rectangle") return [{x:g.x,y:g.y},{x:g.x+g.width,y:g.y},{x:g.x+g.width,y:g.y+g.height},{x:g.x,y:g.y+g.height}];
  if(g.type==="circle"||g.type==="point") return Array.from({length:steps},(_,i)=>({x:g.center.x+Math.cos(i*2*Math.PI/steps)*g.radius,y:g.center.y+Math.sin(i*2*Math.PI/steps)*g.radius}));
  if(g.type==="ellipse") {const a=g.rotation||0;return Array.from({length:steps},(_,i)=>{const t=i*2*Math.PI/steps,x=Math.cos(t)*g.radiusX,y=Math.sin(t)*g.radiusY;return{x:g.center.x+x*Math.cos(a)-y*Math.sin(a),y:g.center.y+x*Math.sin(a)+y*Math.cos(a)};});}
  const b=bounds(g);
  return [{x:b.x,y:b.y},{x:b.x+b.width,y:b.y},{x:b.x+b.width,y:b.y+b.height},{x:b.x,y:b.y+b.height}].map(p=>p);
};
const clampPolygon=(g:VectorGeometry,w:number,h:number) => polygon(g).map(p=>[Math.max(0,Math.min(w,p.x)),Math.max(0,Math.min(h,p.y))] as [number,number]);
const classOrder=(classes:AnnotationClass[])=>[...classes].sort((a,b)=>a.value-b.value);
const stableNameHash=(value:string)=>{let hash=2166136261;for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619)>>>0;return hash;};
const yoloClassMap=(classes:AnnotationClass[])=>new Map(classOrder(classes).map((c,i)=>[c.id,i]));
function yoloLine(a:VectorAnnotation,classes:AnnotationClass[],w:number,h:number,segmentation:boolean) {
  const ci=yoloClassMap(classes).get(a.classId)??0;
  if(segmentation) {
    const pts=clampPolygon(a.geometry,w,h);
    if(pts.length<3)return "";
    return [ci,...pts.flatMap(p=>[(p[0]/w).toFixed(6),(p[1]/h).toFixed(6)])].join(" ");
  }
  const b=bounds(a.geometry),x0=Math.max(0,Math.min(w,b.x)),y0=Math.max(0,Math.min(h,b.y)),x1=Math.max(0,Math.min(w,b.x+b.width)),y1=Math.max(0,Math.min(h,b.y+b.height));
  if(x1<=x0||y1<=y0)return "";
  return [ci,((x0+x1)/2/w).toFixed(6),((y0+y1)/2/h).toFixed(6),((x1-x0)/w).toFixed(6),((y1-y0)/h).toFixed(6)].join(" ");
}
function cocoBundle(images:DatasetImage[], includeSegmentation = true, classPalette?: AnnotationClass[], preserveImagePaths = false) {
  const allClasses=new Map<string,AnnotationClass>();
  (classPalette ?? images.flatMap(image=>image.bundle.classes)).forEach(cls=>allClasses.set(cls.id,cls));
  const orderedClasses=classOrder([...allClasses.values()]);
  const categoryIds=new Map(orderedClasses.map((cls,index)=>[cls.id,index+1]));
  const categories=orderedClasses.map((cls,index)=>({id:index+1,name:cls.name,supercategory:"object",maskforge_id:cls.id,maskforge_value:cls.value}));
  const imageIds=new Map(images.map((image,index)=>[image.id,index+1]));
  let annotationId=1;
  const annotations=images.flatMap(image=>image.bundle.annotations.map(annotation=>{
    const b=bounds(annotation.geometry),pts=clampPolygon(annotation.geometry,image.width,image.height);
    const flat=pts.length>=3?pts.flat():[];
    const x0=Math.max(0,Math.min(image.width,b.x)),y0=Math.max(0,Math.min(image.height,b.y));
    const x1=Math.max(0,Math.min(image.width,b.x+b.width)),y1=Math.max(0,Math.min(image.height,b.y+b.height));
    const bbox=[x0,y0,Math.max(0,x1-x0),Math.max(0,y1-y0)];
    const area=pts.length>=3?Math.abs(pts.reduce((sum,point,index)=>{const next=pts[(index+1)%pts.length];return sum+point[0]*next[1]-next[0]*point[1];},0))/2:0;
    return {id:annotationId++,image_id:imageIds.get(image.id),category_id:categoryIds.get(annotation.classId)??1,segmentation:includeSegmentation&&flat.length?[flat]:[],bbox,area:includeSegmentation?area:bbox[2]*bbox[3],iscrowd:0,
      maskforge:{id:annotation.id,classId:annotation.classId,classValue:annotation.classValue,instanceId:annotation.instanceId??null,geometry:annotation.geometry}};
  }));
  return {info:{year:new Date().getFullYear(),version:"1.0",description:"maskforge vector annotation dataset",contributor:"maskforge",url:"https://github.com/dasdebjeet/maskforge",date_created:new Date().toISOString()},
    licenses:[{id:0,name:"Unknown License",url:""}],
    images:images.map((image,index)=>({id:index+1,file_name:preserveImagePaths?image.name:baseName(image.name),width:image.width,height:image.height,license:0,date_captured:""})),
    categories,annotations};
}
function vocXml(image:DatasetImage) {
  const objects=image.bundle.annotations.map(a=>{
    const b=bounds(a.geometry),x0=Math.max(0,Math.min(image.width,b.x)),y0=Math.max(0,Math.min(image.height,b.y)),x1=Math.max(0,Math.min(image.width,b.x+b.width)),y1=Math.max(0,Math.min(image.height,b.y+b.height));
    if(x1<=x0||y1<=y0)return "";
    const cls=image.bundle.classes.find(c=>c.id===a.classId);
    return "<object><name>"+xml(cls?.name??a.classId)+"</name><pose>Unspecified</pose><truncated>0</truncated><difficult>0</difficult><bndbox><xmin>"+(Math.floor(x0)+1)+"</xmin><ymin>"+(Math.floor(y0)+1)+"</ymin><xmax>"+Math.ceil(x1)+"</xmax><ymax>"+Math.ceil(y1)+"</ymax></bndbox></object>";
  }).join("\n");
  return '<?xml version="1.0" encoding="UTF-8"?>\n<annotation><folder>JPEGImages</folder><filename>'+xml(image.name)+'</filename><path>JPEGImages/'+xml(image.name)+'</path><source><database>Unknown</database></source><size><width>'+image.width+'</width><height>'+image.height+'</height><depth>3</depth></size><segmented>0</segmented>'+objects+'</annotation>';
}
function labelMeJson(image:DatasetImage) {
  const shapes=image.bundle.annotations.map(a=>{
    const g=a.geometry,cls=image.bundle.classes.find(c=>c.id===a.classId);
    let shapeType="polygon",pts:VectorPoint[];
    if(g.type==="rectangle"){shapeType="rectangle";pts=[{x:g.x,y:g.y},{x:g.x+g.width,y:g.y+g.height}];}
    else if(g.type==="point"){shapeType="point";pts=[g.center];}
    else if(g.type==="line"){shapeType=g.points.length===2?"line":"linestrip";pts=g.points;}
    else if(g.type==="circle"){shapeType="circle";pts=[g.center,{x:g.center.x+g.radius,y:g.center.y}];}
    else pts=polygon(g);
    return {label:cls?.name??a.classId,points:pts.map(p=>[p.x,p.y]),group_id:image.bundle.instances.find(instance=>instance.id===a.instanceId)?.value??null,description:"",shape_type:shapeType,flags:{},mask:null,
      maskforge:{id:a.id,classId:a.classId,classValue:a.classValue,instanceId:a.instanceId??null,geometry:a.geometry}};
  });
  return {version:"5.0.1",flags:{},shapes,imagePath:"../img/"+image.name,imageData:null,imageHeight:image.height,imageWidth:image.width,
    maskforge:{format:"maskforge-vector-annotations",version:1,classes:image.bundle.classes,instances:image.bundle.instances}};
}
function cvatXml(images:DatasetImage[]) {
  const classes=new Map<string,AnnotationClass>();images.forEach(i=>i.bundle.classes.forEach(c=>classes.set(c.id,c)));
  const labels=classOrder([...classes.values()]).map(c=>"<label><name>"+xml(c.name)+"</name><type>any</type><attributes/></label>").join("");
  const imageXml=images.map((image,index)=>{
    const shapes=image.bundle.annotations.map(a=>{
      const g=a.geometry,cls=image.bundle.classes.find(c=>c.id===a.classId),label=xml(cls?.name??a.classId),group=image.bundle.instances.find(i=>i.id===a.instanceId)?.value??0;
      const common='label="'+label+'" source="manual" occluded="0" z_order="0" group_id="'+group+'"';
      if(g.type==="rectangle")return "<box "+common+' xtl="'+g.x+'" ytl="'+g.y+'" xbr="'+(g.x+g.width)+'" ybr="'+(g.y+g.height)+'"/>';
      if(g.type==="circle")return "<ellipse "+common+' xtl="'+(g.center.x-g.radius)+'" ytl="'+(g.center.y-g.radius)+'" xbr="'+(g.center.x+g.radius)+'" ybr="'+(g.center.y+g.radius)+'"/>';
      if(g.type==="ellipse"){const b=bounds(g);return "<ellipse "+common+' xtl="'+b.x+'" ytl="'+b.y+'" xbr="'+(b.x+b.width)+'" ybr="'+(b.y+b.height)+'"/>';}
      if(g.type==="point")return "<points "+common+' points="'+g.center.x+","+g.center.y+'"/>';
      if(g.type==="line")return "<polyline "+common+' points="'+g.points.map(p=>p.x+","+p.y).join(";")+'"/>';
      return "<polygon "+common+' points="'+polygon(g).map(p=>p.x+","+p.y).join(";")+'"/>';
    }).join("");
    return '<image id="'+index+'" name="'+xml(image.name)+'" width="'+image.width+'" height="'+image.height+'">'+shapes+"</image>";
  }).join("");
  const timestamp=new Date().toISOString().replace("T"," ").replace(/\.\d{3}Z$/,"+00:00");
  return '<?xml version="1.0" encoding="UTF-8"?><annotations><version>1.1</version><meta><task><id>1</id><name>maskforge dataset</name><size>'+images.length+'</size><mode>annotation</mode><overlap>1</overlap><bugtracker/><flipped>False</flipped><created>'+timestamp+'</created><updated>'+timestamp+'</updated><labels>'+labels+'</labels><segments/></task><dumped>'+timestamp+'</dumped></meta>'+imageXml+"</annotations>";
}
function superviselyMeta(images:DatasetImage[]) {
  const classes=new Map<string,AnnotationClass>();images.forEach(i=>i.bundle.classes.forEach(c=>classes.set(c.id,c)));
  return {
    classes:classOrder([...classes.values()]).map((c,index)=>({title:c.name,shape:"polygon",color:c.color,geometry_config:{},id:index+1,hotkey:"",maskforge_id:c.id,maskforge_value:c.value})),
    tags:[{name:"@label-group-id",value_type:"any_string",color:"#FF0000",id:1,hotkey:"",applicable_type:"objectsOnly",classes:[],target_type:"all"}],
    projectType:"images",projectSettings:{}
  };
}
function superviselyAnnotation(image:DatasetImage) {
  const orderedClasses=classOrder(image.bundle.classes);
  return {description:"",name:image.name,size:{height:image.height,width:image.width},tags:[],objects:image.bundle.annotations.map((a,index)=>{
    const cls=orderedClasses.find(c=>c.id===a.classId),classId=orderedClasses.findIndex(c=>c.id===a.classId)+1;
    const instance=image.bundle.instances.find(item=>item.id===a.instanceId);
    const tags=instance?[{name:"@label-group-id",value:instance.id,labelerLogin:"maskforge"}]:[];
    return {id:index+1,classId,description:"",geometryType:"polygon",labelerLogin:"maskforge",
      createdAt:new Date(a.createdAt).toISOString(),updatedAt:new Date(a.updatedAt).toISOString(),tags,
      classTitle:cls?.name??a.classId,points:{exterior:polygon(a.geometry).map(p=>[p.x,p.y]),interior:[]},
      maskforge:{id:a.id,classId:a.classId,classValue:a.classValue,instanceId:a.instanceId??null,geometry:a.geometry}};
  })};
}
function csvForDataset(images:DatasetImage[]) {
  const quote=(s:string)=>/[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  const rows=[["image_name","image_width","image_height","annotation_id","class_id","class_value","class_name","instance_id","geometry"].join(",")];
  images.forEach(image=>{if(!image.bundle.annotations.length)rows.push([image.name,String(image.width),String(image.height),"","","","","",""].map(quote).join(","));image.bundle.annotations.forEach(a=>{const c=image.bundle.classes.find(x=>x.id===a.classId);rows.push([image.name,String(image.width),String(image.height),a.id,a.classId,String(a.classValue),c?.name??"",a.instanceId??"",JSON.stringify(a.geometry)].map(quote).join(","));});});
  return rows.join("\n");
}
function maskforgeDataset(images:DatasetImage[],hashes:Map<string,string>) {
  return {format:"maskforge-vector-dataset",version:1,images:images.map(i=>({id:i.id,name:i.name,width:i.width,height:i.height,mimeType:i.mimeType,sha256:hashes.get(i.id),bundle:i.bundle}))};
}
function yamlDataset(classes:AnnotationClass[],segmentation:boolean) {
  const names=classOrder(classes).map((c,i)=>"  "+i+": "+JSON.stringify(c.name)).join("\n");
  return "# maskforge dataset export\npath: .\ntrain: images/train\nval: images/val\nmaskforge_task: "+(segmentation?"segment":"detect")+"\nnames:\n"+names+"\n";
}
function crc32(bytes:Uint8Array) {
  let crc=0xffffffff;
  for(const byte of bytes){crc^=byte;for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
}
function u16(view:DataView,offset:number,value:number){view.setUint16(offset,value,true);}
function u32(view:DataView,offset:number,value:number){view.setUint32(offset,value>>>0,true);}
function zipStore(entries:ZipEntry[]):Blob {
  if(entries.length>65535)throw new Error("The dataset contains too many files for a ZIP32 archive.");
  const local:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0;
  for(const entry of entries){
    const name=encoder.encode(safe(entry.name));const data=entry.data;if(data.length>0xffffffff||offset>0xffffffff)throw new Error("The dataset exceeds the ZIP32 archive size limit; export a smaller dataset.");const crc=crc32(data);
    const header=new Uint8Array(30+name.length),v=new DataView(header.buffer);
    u32(v,0,0x04034b50);u16(v,4,20);u16(v,6,0x0800);u16(v,8,0);u16(v,10,0);u16(v,12,0);u32(v,14,crc);u32(v,18,data.length);u32(v,22,data.length);u16(v,26,name.length);u16(v,28,0);header.set(name,30);
    local.push(header,data);
    const ch=new Uint8Array(46+name.length),cv=new DataView(ch.buffer);
    u32(cv,0,0x02014b50);u16(cv,4,20);u16(cv,6,20);u16(cv,8,0x0800);u16(cv,10,0);u16(cv,12,0);u16(cv,14,0);u32(cv,16,crc);u32(cv,20,data.length);u32(cv,24,data.length);u16(cv,28,name.length);u16(cv,30,0);u16(cv,32,0);u16(cv,34,0);u16(cv,36,0);u32(cv,38,0);u32(cv,42,offset);ch.set(name,46);central.push(ch);offset+=header.length+data.length;
  }
  const centralSize=central.reduce((sum,b)=>sum+b.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);
  u32(ev,0,0x06054b50);u16(ev,4,0);u16(ev,6,0);u16(ev,8,entries.length);u16(ev,10,entries.length);u32(ev,12,centralSize);u32(ev,16,offset);u16(ev,20,0);
  return new Blob([...local,...central,end].map(blobPart),{type:"application/zip"});
}
export async function createDatasetArchive(format:DatasetFormat,images:DatasetImage[],datasetName:string):Promise<Blob> {
  if(!images.length)throw new Error("There are no images to export.");
  if(images.some(i=>i.original.size>0xffffffff))throw new Error("An image exceeds the ZIP32 size limit. Split the dataset before exporting.");
  const imageNames=images.map(i=>baseName(i.name).toLowerCase());if(new Set(imageNames).size!==imageNames.length)throw new Error("This dataset contains duplicate image filenames. Rename duplicates before exporting a portable archive.");
  const root=safe(datasetName)||"maskforge-dataset",entries:ZipEntry[]=[];
  const addText=(name:string,value:string)=>entries.push(textEntry(root+"/"+name,value));
  const addBlob=async(name:string,blob:Blob)=>entries.push({name:root+"/"+name,data:new Uint8Array(await blob.arrayBuffer())});
  const allClasses=[...new Map(images.flatMap(i=>i.bundle.classes).map(c=>[c.id,c])).values()];
  const hashes=new Map<string,string>();for(const image of images)hashes.set(image.id,await hashBlob(image.original));
  const nativeDataset=maskforgeDataset(images,hashes);
  if(format!=="maskforge")addText("maskforge-vector-metadata.json",json(nativeDataset));
  if(format==="maskforge") {
    addText("dataset.json",json(nativeDataset));
    for(const i of images)await addBlob("images/"+baseName(i.name),i.original);
  } else if(format==="csv") {
    addText("annotations.csv",csvForDataset(images));
    for(const i of images)await addBlob("images/"+baseName(i.name),i.original);
  } else if(format==="yolo-detection"||format==="yolo-segmentation") {
    const seg=format==="yolo-segmentation";
    const ordered=[...images].sort((a,b)=>stableNameHash(a.name)-stableNameHash(b.name));const valCount=ordered.length>1?Math.max(1,Math.round(ordered.length*0.2)):0;const valIds=new Set(ordered.slice(0,valCount).map(i=>i.id));
    addText("data.yaml",yamlDataset(allClasses,seg).replace("val: images/val","val: images/"+(valCount?"val":"train"))+(valCount===0?"# Single-image dataset: validation points to train; create a separate holdout before evaluating models.\n":""));
    for(const i of ordered){const name=baseName(i.name),split=valIds.has(i.id)?"val":"train";await addBlob("images/"+split+"/"+name,i.original);const lines=i.bundle.annotations.map(a=>yoloLine(a,allClasses,i.width,i.height,seg)).filter(Boolean);addText("labels/"+split+"/"+stem(name)+".txt",lines.join("\n"));}
  } else if(format==="coco") {
    addText("annotations/instances_default.json",json(cocoBundle(images)));
    for(const i of images)await addBlob("images/"+baseName(i.name),i.original);
  } else if(format==="pascal-voc") {
    const ids:string[]=[];
    for(const i of images){const name=baseName(i.name);ids.push(stem(name));await addBlob("JPEGImages/"+name,i.original);addText("Annotations/"+stem(name)+".xml",vocXml(i));}
    addText("ImageSets/Main/train.txt",ids.join("\n")+"\n");
    addText("ImageSets/Main/default.txt",ids.join("\n")+"\n");
    addText("labelmap.txt",["background:::",...classOrder(allClasses).map(c=>c.name+":::")].join("\n")+"\n");
    addText("classes.txt",classOrder(allClasses).map(c=>c.name).join("\n"));
  } else if(format==="labelme") {
    for(const i of images){const name=baseName(i.name);await addBlob("img/"+name,i.original);addText("ann/"+name+".json",json(labelMeJson(i)));}
  } else if(format==="cvat") {
    const ordered=[...images].sort((a,b)=>a.name.localeCompare(b.name));
    for(const i of ordered)await addBlob("images/"+baseName(i.name),i.original);
    addText("annotations.xml",cvatXml(ordered));
  } else if(format==="supervisely") {
    addText("meta.json",json(superviselyMeta(images)));
    for(const i of images){const name=baseName(i.name);await addBlob("dataset-1/img/"+name,i.original);addText("dataset-1/ann/"+name+".json",json(superviselyAnnotation(i)));}
  }
  return zipStore(entries);
}

export type SplitDatasetImage = DatasetImage & { split: "train" | "validation" | "test" };

/** Build a framework-ready archive using the dataset's saved split assignments (never a generated split). */
export async function createSplitAwareDatasetArchive(
  format: "yolo-detection" | "yolo-segmentation" | "coco",
  images: SplitDatasetImage[],
  datasetName: string,
  taskType: "object-detection" | "instance-segmentation",
): Promise<Blob> {
  if (!images.length) throw new Error("There are no images to export.");
  if (images.some(image => image.original.size > 0xffffffff)) throw new Error("An image exceeds the ZIP32 size limit. Split the dataset before exporting.");
  if (format === "yolo-detection" && taskType !== "object-detection") throw new Error("YOLO detection export requires an Object Detection project.");
  if (format === "yolo-segmentation" && taskType !== "instance-segmentation") throw new Error("YOLO segmentation export requires an Instance Segmentation project.");
  const names = images.map(image => baseName(image.name).toLowerCase());
  if (new Set(names).size !== names.length) throw new Error("This dataset contains duplicate image filenames. Rename duplicates before exporting.");
  const root = safe(datasetName) || "maskforge-dataset";
  const entries: ZipEntry[] = [];
  const addText = (name: string, value: string) => entries.push(textEntry(root + "/" + name, value));
  const addBlob = async (name: string, blob: Blob) => entries.push({ name: root + "/" + name, data: new Uint8Array(await blob.arrayBuffer()) });
  const classes = classOrder([...new Map(images.flatMap(image => image.bundle.classes).map(cls => [cls.id, cls])).values()]);
  if (!classes.length) throw new Error("The selected project has no classes. Add at least one class before exporting.");
  const splitNames = ["train", "validation", "test"] as const;
  const splitCounts = Object.fromEntries(splitNames.map(split => [split, images.filter(image => image.split === split).length]));
  if (!splitCounts.train) throw new Error("At least one image must be assigned to the Train split.");
  const hashes = new Map<string, string>();
  for (const image of images) hashes.set(image.id, await hashBlob(image.original));
  addText("maskforge-export-metadata.json", json({
    format: "maskforge-framework-dataset", version: 1, datasetName, taskType, exportFormat: format,
    createdAt: new Date().toISOString(), splitCounts,
    classes: classes.map((cls, index) => ({ exportId: index, id: cls.id, value: cls.value, name: cls.name })),
    images: images.map(image => ({ id: image.id, fileName: baseName(image.name), width: image.width, height: image.height, split: image.split, sha256: hashes.get(image.id) })),
  }));

  if (format === "yolo-detection" || format === "yolo-segmentation") {
    const namesYaml = classes.map((cls, index) => "  " + index + ": " + JSON.stringify(cls.name)).join("\n");
    const yaml = "# maskforge dataset export\npath: .\ntrain: images/train\nval: images/validation\n"
      + (splitCounts.test ? "test: images/test\n" : "")
      + "maskforge_task: " + (format === "yolo-segmentation" ? "segment" : "detect") + "\nnames:\n" + namesYaml + "\n";
    addText("data.yaml", yaml);
    for (const image of images) {
      const fileName = baseName(image.name);
      await addBlob("images/" + image.split + "/" + fileName, image.original);
      const labels = image.bundle.annotations.map(annotation => yoloLine(annotation, classes, image.width, image.height, format === "yolo-segmentation")).filter(Boolean);
      addText("labels/" + image.split + "/" + stem(fileName) + ".txt", labels.join("\n") + (labels.length ? "\n" : ""));
    }
  } else {
    for (const split of splitNames) {
      const splitImages = images.filter(image => image.split === split);
      if (!splitImages.length) continue;
      addText("annotations/instances_" + split + ".json", json(cocoBundle(splitImages.map(image => ({ ...image, name: "images/" + split + "/" + baseName(image.name) })), taskType === "instance-segmentation", classes, true)));
      for (const image of splitImages) await addBlob("images/" + split + "/" + baseName(image.name), image.original);
    }
  }
  return zipStore(entries);
}

export function downloadArchive(blob:Blob,filename:string) {
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function unzip(file:File):Promise<Map<string,Uint8Array>> {
  const bytes=new Uint8Array(await file.arrayBuffer()),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let eocd=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){if(view.getUint32(i,true)===0x06054b50){eocd=i;break;}}
  if(eocd<0)throw new Error("The ZIP archive directory is missing or invalid.");
  const count=view.getUint16(eocd+10,true);let cursor=view.getUint32(eocd+16,true);const files=new Map<string,Uint8Array>();
  for(let i=0;i<count;i++){
    if(view.getUint32(cursor,true)!==0x02014b50)throw new Error("The ZIP central directory is malformed.");
    const flags=view.getUint16(cursor+8,true),method=view.getUint16(cursor+10,true),expectedCrc=view.getUint32(cursor+16,true),compressed=view.getUint32(cursor+20,true),uncompressed=view.getUint32(cursor+24,true),nameLen=view.getUint16(cursor+28,true),extraLen=view.getUint16(cursor+30,true),commentLen=view.getUint16(cursor+32,true),localOffset=view.getUint32(cursor+42,true);
    const name=decoder.decode(bytes.subarray(cursor+46,cursor+46+nameLen));cursor+=46+nameLen+extraLen+commentLen;
    if(flags&1)throw new Error("Password-protected ZIP archives are not supported.");
    if(compressed===0xffffffff||uncompressed===0xffffffff)throw new Error("ZIP64 archives are not supported yet.");
    if(!name||name.endsWith("/")||name.split("/").some(p=>p===".."))continue;
    if(view.getUint32(localOffset,true)!==0x04034b50)continue;
    const localName=view.getUint16(localOffset+26,true),localExtra=view.getUint16(localOffset+28,true),start=localOffset+30+localName+localExtra,compressedData=bytes.slice(start,start+compressed);
    let data:Uint8Array;
    if(method===0)data=compressedData;
    else if(method===8){if(typeof DecompressionStream==="undefined")throw new Error("This browser cannot decompress standard ZIP archives.");const stream=new Blob([compressedData]).stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat));data=new Uint8Array(await new Response(stream).arrayBuffer());}
    else throw new Error("Unsupported ZIP compression method "+method+".");
    if(data.length!==uncompressed||crc32(data)!==expectedCrc)throw new Error("ZIP integrity check failed for "+name+".");
    files.set(safe(name),data);
  }
  return files;
}
const fileBySuffix=(files:Map<string,Uint8Array>,suffix:string) => [...files].find(([name])=>name.toLowerCase().endsWith(suffix.toLowerCase()));
function bundleFor(imageName:string,width:number,height:number,annotations:VectorAnnotation[],classes:AnnotationClass[],instances:AnnotationInstance[]=[]):ImportedDatasetItem {
  return {imageName:baseName(imageName),width,height,bundle:{annotations:annotations.filter(validateVectorAnnotation),classes,instances}};
}
function readmaskforgeBundle(raw:Record<string,unknown>,fallbackClasses:AnnotationClass[]=[]):ImportedDatasetItem[] {
  const data=raw as Record<string,any>;
  if(Array.isArray(data.images)&&data.format==="maskforge-vector-dataset")return data.images.map((i:any)=>({...bundleFor(i.name,i.width,i.height,i.bundle?.annotations??[],i.bundle?.classes??fallbackClasses,i.bundle?.instances??[]),sourceHash:typeof i.sha256==="string"?i.sha256:undefined}));
  const image=data.image as Record<string,any>|undefined;
  if(image&&Array.isArray(data.annotations))return [bundleFor(image.name,image.width,image.height,data.annotations,data.classes??fallbackClasses,data.instances??[])];
  return [];
}
function parseCsvRows(input:string):string[][] {
  const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
  for(let i=0;i<input.length;i++){const c=input[i];if(quoted){if(c==='"'&&input[i+1]==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;}else if(c==='"')quoted=true;else if(c===","){row.push(cell);cell="";}else if(c==="\n"||c==="\r"){if(c==="\r"&&input[i+1]==="\n")i++;row.push(cell);if(row.some(v=>v))rows.push(row);row=[];cell="";}else cell+=c;}
  row.push(cell);if(row.some(v=>v))rows.push(row);return rows;
}
function parseCsvDataset(input:string):ImportedDatasetItem[] {
  const rows=parseCsvRows(input);const headers=rows.shift()??[],index=new Map(headers.map((h,i)=>[h,i]));
  const grouped=new Map<string,{width:number;height:number;annotations:VectorAnnotation[];classes:AnnotationClass[];instances:AnnotationInstance[]}>();
  for(const row of rows){const get=(key:string)=>row[index.get(key)??-1]??"";const name=get("image_name")||get("image")||"image";const width=Number(get("image_width")||get("width")),height=Number(get("image_height")||get("height"));if(!grouped.has(name))grouped.set(name,{width,height,annotations:[],classes:[],instances:[]});const group=grouped.get(name)!;
    try{if(!get("geometry"))continue;const geometry=JSON.parse(get("geometry")) as VectorGeometry;const classId=get("class_id")||get("class_name"),classValue=Number(get("class_value")||1),className=get("class_name")||classId;let cls=group.classes.find(c=>c.id===classId);if(!cls){cls={id:classId,value:classValue,name:className,color:"#ff7048"};group.classes.push(cls);}const instanceId=get("instance_id")||undefined;const id=get("annotation_id")||crypto.randomUUID();const annotation:VectorAnnotation={id,classId:cls.id,classValue:cls.value,instanceId,geometry,createdAt:Date.now(),updatedAt:Date.now()};if(validateVectorAnnotation(annotation))group.annotations.push(annotation);if(instanceId&&!group.instances.some(v=>v.id===instanceId))group.instances.push({id:instanceId,value:group.instances.length+1,classValue:cls.value,name:"Object "+(group.instances.length+1)});}catch{}
  }
  return [...grouped].map(([name,g])=>bundleFor(name,g.width,g.height,g.annotations,g.classes,g.instances));
}
async function parseYolo(files:Map<string,Uint8Array>,expectedFormat:"yolo-detection"|"yolo-segmentation",onProgress?:(completed:number,total:number)=>void):Promise<ImportedDatasetItem[]> {
  const yaml=fileBySuffix(files,"data.yaml")||fileBySuffix(files,"data.yml");if(!yaml)throw new Error("YOLO archive is missing data.yaml.");
  const y=decoder.decode(yaml[1]),task=y.match(/maskforge_task:\s*(detect|segment)/)?.[1];if(task&&task!==(expectedFormat==="yolo-segmentation"?"segment":"detect"))throw new Error("The selected YOLO import type does not match the archive task.");
  const names=new Map<number,string>(),yamlLines=y.split(/\r?\n/);let readingNames=false,listIndex=0;
  const cleanYamlName=(raw:string)=>{let value=raw.trim();if(value.charCodeAt(0)===34){try{value=JSON.parse(value);}catch{}}else if(value.charCodeAt(0)===39&&value.charCodeAt(value.length-1)===39)value=value.slice(1,-1).replaceAll("''","'");return value;};
  for(const line of yamlLines){
    if(/^names:\s*/.test(line)){readingNames=true;const inline=line.slice(line.indexOf(":")+1).trim();if(inline.startsWith("[")&&inline.endsWith("]")){inline.slice(1,-1).split(",").map(cleanYamlName).filter(Boolean).forEach(name=>names.set(listIndex++,name));readingNames=false;}else if(inline.startsWith("{")&&inline.endsWith("}")){inline.slice(1,-1).split(",").forEach(pair=>{const match=pair.match(/\s*(\d+)\s*:\s*(.*?)\s*$/);if(match)names.set(Number(match[1]),cleanYamlName(match[2]));});readingNames=false;}continue;}
    if(!readingNames)continue;if(/^#/.test(line)||!line.trim())continue;if(/^\S/.test(line))break;
    const mapping=line.match(/^\s*(?:(\d+)\s*:|-\s*)\s*(.*?)\s*$/);if(!mapping||!mapping[2])continue;
    const index=mapping[1]===undefined?listIndex++:Number(mapping[1]);names.set(index,cleanYamlName(mapping[2]));
  }
  const labelFiles=[...files].filter(([name])=>/(^|\/)labels\//i.test(name)&&name.toLowerCase().endsWith(".txt"));
  const imageFiles=[...files].filter(([name])=>/(^|\/)images\//i.test(name)&&/\.(jpg|jpeg|png|webp|bmp|avif|tif|tiff)$/i.test(name));
  const parsed:ImportedDatasetItem[]=[];
  const batchSize=24;
  for(let offset=0;offset<imageFiles.length;offset+=batchSize){
    const batch=await Promise.all(imageFiles.slice(offset,offset+batchSize).map(async ([imagePath,imageBytes])=>{
    const name=baseName(imagePath),expectedLabelPath=safe(imagePath.replace(/(^|\/)images\//i,"$1labels/").replace(/\.[^.]+$/,".txt")),label=files.has(expectedLabelPath)?[expectedLabelPath,files.get(expectedLabelPath)!] as [string,Uint8Array]:labelFiles.find(([path])=>stem(baseName(path)).toLowerCase()===stem(name).toLowerCase());
    let imageDims={width:0,height:0};try{const bitmap=await createImageBitmap(new Blob([blobPart(imageBytes)]));imageDims={width:bitmap.width,height:bitmap.height};bitmap.close();}catch{throw new Error("Could not read image dimensions for "+name+".");}const annotations:VectorAnnotation[]=[],classes:AnnotationClass[]=[...names].map(([index,name])=>({id:"yolo-class-"+index,value:index+1,name,color:"#ff7048"}));
    const getClass=(index:number)=>{let c=classes.find(v=>v.value===index+1);if(!c){c={id:"yolo-class-"+index,value:index+1,name:names.get(index)||("class"+index),color:"#ff7048"};classes.push(c);}return c;};
    if(label)for(const line of decoder.decode(label[1]).split(/\r?\n/)){const values=line.trim().split(/\s+/).map(Number);if(values.length<5||values.some(v=>!Number.isFinite(v))||!Number.isInteger(values[0])||values[0]<0)continue;const segmentation=expectedFormat==="yolo-segmentation";if((segmentation&&(values.length<7||(values.length-1)%2!==0))||(!segmentation&&values.length!==5))throw new Error("The selected YOLO import type does not match label rows in "+name+".");if(values.slice(1).some(v=>v<0||v>1))throw new Error("YOLO coordinates must be normalized to the 0–1 range in "+name+".");const c=getClass(values[0]);let geometry:VectorGeometry;
      if(values.length===5){const [_,cx,cy,w,h]=values;geometry={type:"rectangle",x:(cx-w/2)*imageDims.width,y:(cy-h/2)*imageDims.height,width:w*imageDims.width,height:h*imageDims.height};}
      else {const pts:VectorPoint[]=[];for(let i=1;i+1<values.length;i+=2)pts.push({x:values[i]*imageDims.width,y:values[i+1]*imageDims.height});if(pts.length<3)continue;geometry={type:"polygon",points:pts};}
      annotations.push({id:crypto.randomUUID(),classId:c.id,classValue:c.value,geometry,createdAt:Date.now(),updatedAt:Date.now()});
    }
    return bundleFor(name,imageDims.width,imageDims.height,annotations,classes);
    }));
    parsed.push(...batch);
    onProgress?.(Math.min(offset+batch.length,imageFiles.length),imageFiles.length);
    if(offset+batchSize<imageFiles.length)await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
  }
  return parsed;
}
function parseXml(source:string):Document {const doc=new DOMParser().parseFromString(source,"application/xml");if(doc.querySelector("parsererror"))throw new Error("The XML annotation file is malformed.");return doc;}
function parseVoc(files:Map<string,Uint8Array>):ImportedDatasetItem[] {
  const mapFile=fileBySuffix(files,"labelmap.txt"),mapNames=mapFile?decoder.decode(mapFile[1]).split(/\r?\n/).map(line=>line.split(":::")[0].trim()).filter(name=>name&&name.toLowerCase()!=="background"):[];
  const xmlFiles=[...files].filter(([n])=>/\/annotations\/.*\.xml$/i.test(n));return xmlFiles.map(([path,data])=>{
    const doc=parseXml(decoder.decode(data)),filename=doc.querySelector("filename")?.textContent||stem(baseName(path))+".jpg",width=Number(doc.querySelector("size > width")?.textContent||0),height=Number(doc.querySelector("size > height")?.textContent||0);
    const classes:AnnotationClass[]=mapNames.map((name,index)=>({id:"voc-"+name,value:index+1,name,color:"#ff7048"})),annotations:VectorAnnotation[]=[];
    doc.querySelectorAll("object").forEach(obj=>{const name=obj.querySelector("name")?.textContent||"Class";let c=classes.find(v=>v.name===name);if(!c){c={id:"voc-"+name,value:classes.length+1,name,color:"#ff7048"};classes.push(c);}const b=obj.querySelector("bndbox");if(!b)return;const xmin=Number(b.querySelector("xmin")?.textContent||1)-1,ymin=Number(b.querySelector("ymin")?.textContent||1)-1,xmax=Number(b.querySelector("xmax")?.textContent||0),ymax=Number(b.querySelector("ymax")?.textContent||0);if(xmax<=xmin||ymax<=ymin)return;annotations.push({id:crypto.randomUUID(),classId:c.id,classValue:c.value,geometry:{type:"rectangle",x:xmin,y:ymin,width:xmax-xmin,height:ymax-ymin},createdAt:Date.now(),updatedAt:Date.now()});});
    return bundleFor(filename,width,height,annotations,classes);
  });
}
function parseLabelMe(files:Map<string,Uint8Array>):ImportedDatasetItem[] {
  return [...files].filter(([n])=>/\.json$/i.test(n)&&!/meta\.json$/i.test(n)).flatMap(([,data])=>{
    const raw=JSON.parse(decoder.decode(data)) as any;if(!Array.isArray(raw.shapes)||!raw.imagePath)return [];
    const imageName=baseName(raw.imagePath),classes:AnnotationClass[]=raw.maskforge?.classes??[],instances:AnnotationInstance[]=raw.maskforge?.instances??[],annotations:VectorAnnotation[]=[];
    raw.shapes.forEach((shape:any)=>{const mf=shape.maskforge;let cls=classes.find(c=>c.id===mf?.classId)||classes.find(c=>c.name===shape.label);if(!cls){cls={id:"labelme-"+shape.label,value:classes.length+1,name:shape.label||"Class",color:"#ff7048"};classes.push(cls);}let geometry:VectorGeometry|undefined=mf?.geometry;
      const pts=(shape.points||[]).map((p:number[])=>({x:Number(p[0]),y:Number(p[1])}));
      if(!geometry&&shape.shape_type==="rectangle"&&pts.length>=2)geometry={type:"rectangle",x:Math.min(pts[0].x,pts[1].x),y:Math.min(pts[0].y,pts[1].y),width:Math.abs(pts[1].x-pts[0].x),height:Math.abs(pts[1].y-pts[0].y)};
      if(!geometry&&shape.shape_type==="circle"&&pts.length>=2)geometry={type:"circle",center:pts[0],radius:Math.hypot(pts[1].x-pts[0].x,pts[1].y-pts[0].y)};
      if(!geometry&&shape.shape_type==="point"&&pts.length)geometry={type:"point",center:pts[0],radius:3};
      if(!geometry&&["line","linestrip","linestring"].includes(shape.shape_type)&&pts.length>=2)geometry={type:"line",points:pts,strokeWidth:2};
      if(!geometry&&pts.length>=3)geometry={type:"polygon",points:pts};
      if(geometry)annotations.push({id:mf?.id||crypto.randomUUID(),classId:mf?.classId||cls.id,classValue:Number(mf?.classValue??cls.value),instanceId:mf?.instanceId||shape.group_id||undefined,geometry,createdAt:Date.now(),updatedAt:Date.now()});
    });
    return [bundleFor(imageName,Number(raw.imageWidth||0),Number(raw.imageHeight||0),annotations,classes,instances)];
  });
}
function parseCoco(files:Map<string,Uint8Array>):ImportedDatasetItem[] {
  const item=[...files].find(([name,data])=>/\.json$/i.test(name)&&(()=>{
    try{const candidate=JSON.parse(decoder.decode(data));return Array.isArray(candidate.images)&&Array.isArray(candidate.annotations)&&Array.isArray(candidate.categories);}catch{return false;}
  })());
  if(!item)throw new Error("COCO archive has no JSON file with images, annotations, and categories.");
  const raw=JSON.parse(decoder.decode(item[1])) as any;
  const categoryMap=new Map<number,AnnotationClass>();
  const usedClassValues=new Set<number>();
  const classes:AnnotationClass[]=(raw.categories||[]).map((category:any,index:number)=>{
    const sourceId=Number(category.id);
    const sourceValue=Number(category.maskforge_value??sourceId);
    let value=Number.isInteger(sourceValue)&&sourceValue>0&&sourceValue<=255&&!usedClassValues.has(sourceValue)?sourceValue:1;
    while(usedClassValues.has(value)&&value<=255)value++;
    if(value>255)throw new Error("COCO contains more than 255 distinct categories, which maskforge cannot represent.");
    usedClassValues.add(value);
    const cls:AnnotationClass={id:String(category.maskforge_id??"coco-"+category.id),value,name:String(category.name||"Class "+(index+1)),color:"#ff7048"};
    categoryMap.set(sourceId,cls);
    return cls;
  });
  return (raw.images||[]).map((image:any)=>{
    const annotations:VectorAnnotation[]=[];
    const instances:AnnotationInstance[]=[];
    const seenInstances=new Set<string>();
    const imageAnnotations=(raw.annotations||[]).filter((annotation:any)=>Number(annotation.image_id)===Number(image.id));
    imageAnnotations.forEach((annotation:any)=>{
      const mf=annotation.maskforge||{};
      const category=categoryMap.get(Number(annotation.category_id));
      if(!category)return;
      const maskforgeClass=classes.find(cls=>cls.id===String(mf.classId??""));
      const cls=maskforgeClass??category;
      const instanceId=mf.instanceId?String(mf.instanceId):"coco-instance-"+String(annotation.id);
      const addInstance=()=>{
        if(seenInstances.has(instanceId))return;
        seenInstances.add(instanceId);
        instances.push({id:instanceId,value:instances.length+1,classValue:cls.value,name:"Object "+(instances.length+1)});
      };
      const addGeometry=(geometry:VectorGeometry,id?:string)=>{
        const vector:VectorAnnotation={id:id??crypto.randomUUID(),classId:cls.id,classValue:cls.value,instanceId,geometry,createdAt:Date.now(),updatedAt:Date.now()};
        if(validateVectorAnnotation(vector)){annotations.push(vector);addInstance();}
      };
      const nativeGeometry=mf.geometry as VectorGeometry|undefined;
      if(nativeGeometry){
        addGeometry(nativeGeometry,mf.id?String(mf.id):undefined);
        return;
      }
      const segmentation=annotation.segmentation;
      const polygons=Array.isArray(segmentation)?segmentation.filter((segment:any)=>Array.isArray(segment)&&segment.length>=6&&segment.length%2===0):[];
      let importedPolygon=false;
      polygons.forEach((segment:number[],partIndex:number)=>{
        const points:VectorPoint[]=[];
        for(let index=0;index<segment.length;index+=2){
          const x=Number(segment[index]),y=Number(segment[index+1]);
          if(Number.isFinite(x)&&Number.isFinite(y))points.push({x,y});
        }
        if(points.length>=3){
          const xValues=[...new Set(points.map(point=>point.x))],yValues=[...new Set(points.map(point=>point.y))];
          const geometry:VectorGeometry=points.length===4&&xValues.length===2&&yValues.length===2&&new Set(points.map(point=>point.x+","+point.y)).size===4
            ?{type:"rectangle",x:Math.min(...xValues),y:Math.min(...yValues),width:Math.max(...xValues)-Math.min(...xValues),height:Math.max(...yValues)-Math.min(...yValues)}
            :{type:"polygon",points};
          addGeometry(geometry,partIndex===0&&mf.id?String(mf.id):undefined);importedPolygon=true;
        }
      });
      if(importedPolygon)return;
      // RLE masks and bbox-only COCO detections are represented as editable rectangles.
      if(Array.isArray(annotation.bbox)&&annotation.bbox.length>=4){
        const [x,y,width,height]=annotation.bbox.slice(0,4).map(Number);
        if([x,y,width,height].every(Number.isFinite)&&width>0&&height>0)addGeometry({type:"rectangle",x,y,width,height},mf.id?String(mf.id):undefined);
      }
    });
    return bundleFor(image.file_name,image.width,image.height,annotations,classes,instances);
  });
}
function parseCvat(files:Map<string,Uint8Array>):ImportedDatasetItem[] {
  const item=fileBySuffix(files,"annotations.xml");if(!item)throw new Error("CVAT archive is missing annotations.xml.");
  const doc=parseXml(decoder.decode(item[1])),labels=[...doc.querySelectorAll("meta label name")].map(n=>n.textContent||"Class"),images=[...doc.querySelectorAll("image")];
  return images.map(image=>{const name=image.getAttribute("name")||"image",width=Number(image.getAttribute("width")||0),height=Number(image.getAttribute("height")||0),classes:AnnotationClass[]=labels.map((label,i)=>({id:"cvat-"+label,value:i+1,name:label,color:"#ff7048"})),annotations:VectorAnnotation[]=[];
    image.querySelectorAll(":scope > box, :scope > ellipse, :scope > points, :scope > polyline, :scope > polygon").forEach(node=>{const label=node.getAttribute("label")||labels[0]||"Class";let cls=classes.find(c=>c.name===label);if(!cls){cls={id:"cvat-"+label,value:classes.length+1,name:label,color:"#ff7048"};classes.push(cls);}const num=(key:string)=>Number(node.getAttribute(key)||0);let geometry:VectorGeometry|undefined;
      if(node.tagName==="box")geometry={type:"rectangle",x:num("xtl"),y:num("ytl"),width:num("xbr")-num("xtl"),height:num("ybr")-num("ytl")};
      else if(node.tagName==="ellipse"){const x=(num("xtl")+num("xbr"))/2,y=(num("ytl")+num("ybr"))/2;geometry={type:"ellipse",center:{x,y},radiusX:(num("xbr")-num("xtl"))/2,radiusY:(num("ybr")-num("ytl"))/2};}
      else {const pts=(node.getAttribute("points")||"").split(";").filter(Boolean).map(p=>{const [x,y]=p.split(",").map(Number);return{x,y};});if(node.tagName==="points"&&pts.length)geometry={type:"point",center:pts[0],radius:3};else if(node.tagName==="polyline"&&pts.length>=2)geometry={type:"line",points:pts,strokeWidth:2};else if(pts.length>=3)geometry={type:"polygon",points:pts};}
      if(geometry){const groupId=node.getAttribute("group_id");annotations.push({id:crypto.randomUUID(),classId:cls.id,classValue:cls.value,instanceId:groupId&&groupId!=="0"?groupId:undefined,geometry,createdAt:Date.now(),updatedAt:Date.now()});}
    });return bundleFor(name,width,height,annotations,classes);});
}
function parseSupervisely(files:Map<string,Uint8Array>):ImportedDatasetItem[] {
  const meta=fileBySuffix(files,"meta.json");if(!meta)throw new Error("Supervisely project is missing meta.json.");
  const metadata=JSON.parse(decoder.decode(meta[1])) as any,classes:AnnotationClass[]=(metadata.classes||[]).map((c:any,i:number)=>({id:String(c.maskforge_id??("supervisely-"+c.id)),value:Number(c.maskforge_value??i+1),name:c.title,color:c.color||"#ff7048"}));
  return [...files].filter(([n])=>/\/ann\/.*\.json$/i.test(n)).map(([path,data])=>{const raw=JSON.parse(decoder.decode(data)) as any,name=raw.name||baseName(path).replace(/\.json$/i,""),annotations:VectorAnnotation[]=[];
    (raw.objects||[]).forEach((o:any)=>{const mf=o.maskforge,cls=classes.find(c=>c.name===o.classTitle)||classes[Number(o.classId)-1]||classes[0];if(!cls)return;let geometry:VectorGeometry|undefined=mf?.geometry;const pts=(o.points?.exterior||[]).map((p:number[])=>({x:Number(p[0]),y:Number(p[1])}));
      if(!geometry&&o.geometryType==="rectangle"&&pts.length>=2)geometry={type:"rectangle",x:pts[0].x,y:pts[0].y,width:pts[1].x-pts[0].x,height:pts[1].y-pts[0].y};
      if(!geometry&&o.geometryType==="point"&&pts.length)geometry={type:"point",center:pts[0],radius:3};
      if(!geometry&&o.geometryType==="line"&&pts.length>=2)geometry={type:"line",points:pts,strokeWidth:2};
      if(!geometry&&pts.length>=3)geometry={type:"polygon",points:pts};
      if(geometry){const groupTag=(o.tags||[]).find((tag:any)=>tag.name==="@label-group-id");annotations.push({id:mf?.id||crypto.randomUUID(),classId:mf?.classId||cls.id,classValue:Number(mf?.classValue??cls.value),instanceId:mf?.instanceId||groupTag?.value||undefined,geometry,createdAt:Date.now(),updatedAt:Date.now()});}
    });return bundleFor(name,Number(raw.size?.width||0),Number(raw.size?.height||0),annotations,classes);});
}
export async function importDatasetArchive(file:File,format:DatasetFormat,onProgress?:(completed:number,total:number)=>void):Promise<ImportedDatasetItem[]> {
  const files=await unzip(file);let result:ImportedDatasetItem[]=[];
  if(format==="maskforge"){const f=fileBySuffix(files,"dataset.json");if(!f)throw new Error("maskforge archive is missing dataset.json.");result=readmaskforgeBundle(JSON.parse(decoder.decode(f[1])) as Record<string,unknown>);}
  else if(format==="csv"){const f=fileBySuffix(files,"annotations.csv");if(!f)throw new Error("CSV dataset archive is missing annotations.csv.");result=parseCsvDataset(decoder.decode(f[1]));}
  else if(format==="yolo-detection"||format==="yolo-segmentation")result=await parseYolo(files,format,onProgress);
  else if(format==="coco")result=parseCoco(files);
  else if(format==="pascal-voc")result=parseVoc(files);
  else if(format==="labelme")result=parseLabelMe(files);
  else if(format==="cvat")result=parseCvat(files);
  else if(format==="supervisely")result=parseSupervisely(files);
  if(!result.length)throw new Error("No supported annotations were found in this dataset archive.");
  const sidecar=fileBySuffix(files,"maskforge-vector-metadata.json");
  if(sidecar){const exact=readmaskforgeBundle(JSON.parse(decoder.decode(sidecar[1])) as Record<string,unknown>);if(exact.length)result=exact;}
  const classRegistry = ensureUniqueClassColors([...new Map(result.flatMap(entry => entry.bundle.classes).map(cls => [cls.id, cls])).values()].sort((a, b) => a.value - b.value));
  result = result.map(entry => ({ ...entry, bundle: { ...entry.bundle, classes: classRegistry } }));
  const archiveImages=[...files].filter(([name])=>/\.(jpg|jpeg|png|webp|bmp|avif|tif|tiff)$/i.test(name));
  const verified:ImportedDatasetItem[]=[];
  for(const entry of result){const match=archiveImages.find(([name])=>baseName(name).toLowerCase()===entry.imageName.toLowerCase());if(match){const digest=await sha256Bytes(match[1]);if(entry.sourceHash&&entry.sourceHash!==digest)throw new Error("The maskforge metadata checksum does not match the archived image "+entry.imageName+".");const splitMatch=match[0].match(/(?:^|\/)images\/(train|val|valid|validation|test)\//i);const split=splitMatch?(splitMatch[1].toLowerCase()==="train"?"train":splitMatch[1].toLowerCase()==="test"?"test":"validation"):undefined;const ext=match[0].split(".").pop()?.toLowerCase();const mime=ext==="png"?"image/png":ext==="webp"?"image/webp":ext==="bmp"?"image/bmp":ext==="avif"?"image/avif":"image/jpeg";verified.push({...entry,sourceHash:digest,original:new Blob([blobPart(match[1])],{type:mime}),split});}else verified.push(entry);}
  return verified;
}

export async function importSingleImageDatasetFormat(files: File[], format: DatasetFormat, current: { annotations: VectorAnnotation[]; classes: AnnotationClass[]; instances: AnnotationInstance[] }, image: { name: string; width: number; height: number; original: Blob }): Promise<{ annotations: VectorAnnotation[]; classes: AnnotationClass[]; instances: AnnotationInstance[] }> {
  const primary = files.find(file => file.name.toLowerCase() !== "classes.txt") || files[0];
  if (!primary) throw new Error("Choose an annotation file to import.");
  if (format === "csv") return importAnnotationFile(primary, current);
  const bytes = async (file: File) => new Uint8Array(await file.arrayBuffer());
  const map = new Map<string, Uint8Array>();
  const source = await bytes(primary);
  const name = image.name.split("/").pop() || image.name;
  const base = name.replace(/\.[^.]+$/, "");
  if (format === "maskforge") {
    const parsed = JSON.parse(decoder.decode(source)) as Record<string, unknown>;
    const items = readmaskforgeBundle(parsed, current.classes);
    if (!items.length) throw new Error("The JSON file is not a maskforge single-image annotation export.");
    return items[0].bundle;
  }
  if (format === "yolo-detection" || format === "yolo-segmentation") {
    const classFile = files.find(file => file.name.toLowerCase() === "classes.txt");
    const names = classFile ? (await classFile.text()).split(/\r?\n/).map(line => { const match = line.match(/^\s*\d+\s+(.+?)\s*$/); return match ? match[1] : ""; }).filter(Boolean) : current.classes.slice().sort((a,b) => a.value-b.value).map(item => item.name);
    const yamlNames = names.map((value,index) => String(index) + ": " + JSON.stringify(value)).join(", ");
    map.set("data.yaml", encoder.encode("path: .\ntrain: images\nnames: {" + yamlNames + "}\nmaskforge_task: " + (format === "yolo-segmentation" ? "segment" : "detect") + "\n"));
    map.set("images/" + name, new Uint8Array(await image.original.arrayBuffer()));
    map.set("labels/" + base + ".txt", source);
    const items = await parseYolo(map, format);
    if (!items.length) throw new Error("No YOLO annotations were found for this image.");
    return items[0].bundle;
  }
  if (format === "coco") map.set(base + "-coco.json", source);
  else if (format === "pascal-voc") map.set("annotations/" + base + ".xml", source);
  else if (format === "labelme") map.set(base + ".json", source);
  else if (format === "cvat") map.set("annotations.xml", source);
  else if (format === "supervisely") {
    const parsed = JSON.parse(decoder.decode(source)) as Record<string, any>;
    const nativeClasses = parsed.maskforge?.classes || current.classes;
    const metadata = { classes: nativeClasses.map((item: AnnotationClass, index: number) => ({ id: index + 1, title: item.name, color: item.color, maskforge_id: item.id, maskforge_value: item.value })) };
    map.set("meta.json", encoder.encode(JSON.stringify(metadata)));
    map.set("dataset-1/ann/" + base + ".json", source);
  }
  let items: ImportedDatasetItem[] = [];
  if (format === "coco") items = parseCoco(map);
  else if (format === "pascal-voc") items = parseVoc(map);
  else if (format === "labelme") items = parseLabelMe(map);
  else if (format === "cvat") items = parseCvat(map);
  else if (format === "supervisely") items = parseSupervisely(map);
  const item = items.find(entry => entry.imageName.toLowerCase() === name.toLowerCase()) || items[0];
  if (!item) throw new Error("No annotations for the selected image were found in this file.");
  if (item.width && image.width && item.width !== image.width || item.height && image.height && item.height !== image.height) throw new Error("The annotation image dimensions do not match the currently open image.");
  if (!item.bundle.annotations.length) throw new Error("No valid vector annotations were found in this file.");
  return item.bundle;
}


export type SemanticSplitDatasetImage = SplitDatasetImage & { semanticMask: Uint8Array };

/** Encode class IDs as opaque grayscale RGB pixels (0 = background) for broad framework compatibility. */
async function encodeSemanticMaskPng(mask: Uint8Array, width: number, height: number): Promise<Blob> {
  if (mask.length !== width * height) throw new Error("A semantic mask does not match its source image dimensions.");
  if (typeof CompressionStream === "undefined") {
    throw new Error("This browser does not support PNG compression required for single-channel semantic masks.");
  }
  const scanlines = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (width + 1);
    scanlines[rowOffset] = 0;
    scanlines.set(mask.subarray(y * width, (y + 1) * width), rowOffset + 1);
  }
  const compressedStream = new Blob([blobPart(scanlines)]).stream().pipeThrough(new CompressionStream("deflate"));
  const compressed = new Uint8Array(await new Response(compressedStream).arrayBuffer());
  const chunk = (type: string, data: Uint8Array) => {
    const typeBytes = encoder.encode(type);
    const checksumInput = new Uint8Array(typeBytes.length + data.length);
    checksumInput.set(typeBytes);
    checksumInput.set(data, typeBytes.length);
    const output = new Uint8Array(12 + data.length);
    const view = new DataView(output.buffer);
    view.setUint32(0, data.length, false);
    output.set(typeBytes, 4);
    output.set(data, 8);
    view.setUint32(8 + data.length, crc32(checksumInput), false);
    return output;
  };
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width, false);
  headerView.setUint32(4, height, false);
  header[8] = 8;
  header[9] = 0;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const end = new Uint8Array(0);
  return new Blob([blobPart(signature), blobPart(chunk("IHDR", header)), blobPart(chunk("IDAT", compressed)), blobPart(chunk("IEND", end))], { type: "image/png" });
}

/**
 * Package semantic-segmentation images and true 8-bit grayscale class-ID PNG masks.
 * Pixel values are stable project class values; 0 is background. Later vector annotations
 * win in overlaps, matching the Annotation Studio rasterizer's documented rule.
 */
export async function createSemanticSegmentationDatasetArchive(
  images: SemanticSplitDatasetImage[],
  datasetName: string,
  classes: AnnotationClass[],
): Promise<Blob> {
  if (!images.length) throw new Error("There are no images to export.");
  if (!images.some(image => image.split === "train")) throw new Error("At least one image must be assigned to the Train split.");
  if (!classes.length) throw new Error("The selected project has no classes. Add at least one class before exporting.");
  if (classes.some(cls => !Number.isInteger(cls.value) || cls.value < 1 || cls.value > 255)) {
    throw new Error("Semantic mask class values must be unique integers from 1 to 255. Value 0 is reserved for background.");
  }
  if (new Set(classes.map(cls => cls.id)).size !== classes.length || new Set(classes.map(cls => cls.value)).size !== classes.length) {
    throw new Error("The project's class palette contains duplicate IDs or class values.");
  }
  const names = images.map(image => baseName(image.name).toLowerCase());
  if (new Set(names).size !== names.length) throw new Error("This dataset contains duplicate image filenames. Rename duplicates before exporting.");
  const maskStems = images.map(image => stem(baseName(image.name)).toLowerCase());
  if (new Set(maskStems).size !== maskStems.length) throw new Error("Image filenames with the same name but different extensions would overwrite semantic masks. Rename those files before exporting.");
  const classValues = new Set(classes.map(cls => cls.value));
  const root = safe(datasetName) || "maskforge-dataset";
  const entries: ZipEntry[] = [];
  const addText = (name: string, value: string) => entries.push(textEntry(root + "/" + name, value));
  const addBlob = async (name: string, blob: Blob) => entries.push({ name: root + "/" + name, data: new Uint8Array(await blob.arrayBuffer()) });
  const splitNames = ["train", "validation", "test"] as const;
  const splitCounts = Object.fromEntries(splitNames.map(split => [split, images.filter(image => image.split === split).length]));
  const hashes = new Map<string, string>();
  for (const image of images) {
    if (image.semanticMask.length !== image.width * image.height) {
      throw new Error("The generated semantic mask dimensions do not match " + image.name + ".");
    }
    for (const value of image.semanticMask) {
      if (value !== 0 && !classValues.has(value)) {
        throw new Error("The semantic mask for " + image.name + " contains an unknown class ID (" + value + ").");
      }
    }
    hashes.set(image.id, await hashBlob(image.original));
  }
  addText("classes.json", json({
    format: "maskforge-semantic-segmentation",
    version: 1,
    background: { id: 0, name: "background" },
    pixelEncoding: "8-bit single-channel grayscale PNG; each pixel stores its class ID directly",
    overlapPolicy: "Later annotation records overwrite earlier annotations.",
    classes: classOrder(classes).map(cls => ({ pixelValue: cls.value, id: cls.id, name: cls.name, color: cls.color })),
  }));
  addText("maskforge-export-metadata.json", json({
    format: "maskforge-semantic-segmentation-dataset",
    version: 1,
    datasetName,
    taskType: "semantic-segmentation",
    createdAt: new Date().toISOString(),
    splitCounts,
    classes: classOrder(classes).map(cls => ({ pixelValue: cls.value, id: cls.id, name: cls.name })),
    images: images.map(image => ({
      id: image.id,
      fileName: baseName(image.name),
      maskFile: "masks/" + image.split + "/" + stem(baseName(image.name)) + ".png",
      width: image.width,
      height: image.height,
      split: image.split,
      sha256: hashes.get(image.id),
    })),
  }));
  addText("README.txt", [
    "maskforge semantic-segmentation dataset",
    "",
    "images/<split>/ contains source images.",
    "masks/<split>/ contains pixel-label PNG files with matching filename stems.",
    "classes.json maps pixel values to project classes. Pixel value 0 is background.",
    "Mask PNGs use true 8-bit single-channel grayscale encoding; each pixel stores the class ID directly.",
    "Unlabelled pixels are 0. Overlapping vector annotations use the later annotation in saved order.",
    "Train, validation and test membership is taken from the dataset's saved split assignments.",
    "",
  ].join("\n"));
  for (const image of images) {
    const fileName = baseName(image.name);
    await addBlob("images/" + image.split + "/" + fileName, image.original);
    const maskBlob = await encodeSemanticMaskPng(image.semanticMask, image.width, image.height);
    await addBlob("masks/" + image.split + "/" + stem(fileName) + ".png", maskBlob);
  }
  return zipStore(entries);
}
