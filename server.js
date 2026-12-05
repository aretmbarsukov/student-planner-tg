const fs=require("fs");const zlib=require("zlib");const path=require("path");
const b64="PLACEHOLDER_B64";
const target=path.join(__dirname,"_server_restored.js");
if(!fs.existsSync(target)||fs.statSync(target).size<10000){
  fs.writeFileSync(target,zlib.inflateSync(Buffer.from(b64,"base64")));
}
module.exports=require("./_server_restored.js");
