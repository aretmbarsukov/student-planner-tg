const fs=require("fs");const zlib=require("zlib");const path=require("path");
const p1=fs.readFileSync(path.join(__dirname,"server_p1.txt"),"utf8").trim();
const p2=fs.readFileSync(path.join(__dirname,"server_p2.txt"),"utf8").trim();
const target=path.join(__dirname,"_server_restored.js");
if(!fs.existsSync(target)||fs.statSync(target).size<10000){
  fs.writeFileSync(target,zlib.inflateSync(Buffer.from(p1+p2,"base64")));
}
module.exports=require("./_server_restored.js");
