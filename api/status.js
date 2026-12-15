"use strict";
const {snapshot}=require("../dashboard.cjs");
const {createHash,timingSafeEqual}=require("node:crypto");
const hash=s=>createHash("sha256").update(s).digest();
module.exports=async function status(req,res){
  res.setHeader("Cache-Control","private, no-store");
  if(req.method!=="GET")return res.status(405).end();
  const password=process.env.DASHBOARD_PASSWORD;
  if(!password)return res.status(200).json({issue:"Set DASHBOARD_PASSWORD in Vercel and redeploy to enable account access.",running:null});
  const expected="Basic "+Buffer.from("trader:"+password).toString("base64");
  if(!timingSafeEqual(hash(req.headers.authorization||""),hash(expected))){
    res.setHeader("WWW-Authenticate",'Basic realm="Trading dashboard", charset="UTF-8"');
    return res.status(401).end();
  }
  if(req.query?.login)return res.redirect(303,"/");
  return res.status(200).json(await snapshot(true));
};
