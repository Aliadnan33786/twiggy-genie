import {Router} from 'express';
import {z} from 'zod';
import {secureDeployment} from './security.js';
import {StoreError} from './store.js';
import {authenticatePartner,createPartner,loginPartner,revokePartner,partnerDashboard,partnerReceipt,editPartnerMenu,
  createPartnerOrder,transitionPartnerOrder,ORDER_ACTIONS} from './partner.js';

const cookieName='twiggy_partner';
const cookieOptions={httpOnly:true,secure:secureDeployment(),sameSite:'strict',path:'/api/partner'};
const login=z.object({email:z.string().trim().email().max(254),password:z.string().min(8).max(100)}).strict();
const city=z.string().trim().min(1).max(40);
const signup=login.extend({restaurant_name:z.string().trim().min(2).max(80),city});
const demo=z.object({city:city.optional().default('Bengaluru')}).strict();
const empty=z.object({}).strict();
const id=z.string().uuid();
const menuPatch=z.object({price:z.number().min(1).max(50_000)
  .refine(price=>Math.abs(price*100-Math.round(price*100))<0.000001).optional(),
  available:z.boolean().optional(),
}).strict().refine(p=>p.price!==undefined||p.available!==undefined);
const orderAction=z.object({action:z.enum(ORDER_ACTIONS)}).strict();
function getPartnerCookie(req){
  const parts=(req.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
  return parts.length===1?parts[0].slice(cookieName.length+1):'';
}
async function issuePartnerCookie(req,res,result){
  const previous=getPartnerCookie(req);
  if(previous&&previous!==result.token)await revokePartner(previous);
  res.cookie(cookieName,result.token,{...cookieOptions,maxAge:result.maxAge});
}
async function requirePartner(req,res,next){
  const partner=await authenticatePartner(getPartnerCookie(req));
  if(!partner)throw new StoreError(401,'Sign in to your partner workspace.');
  res.locals.partner=partner;
  next();
}
export function createPartnerRouter({limit,permitRate}){
  const router=Router();
  async function limitWrite(req,res,next){
    if(await permitRate(res,'partner-user',res.locals.partner.id,90))next();
  }
  router.post('/auth/signup',limit('partner-signup',12),async(req,res)=>{
    const input=signup.parse(req.body);
    const result=await createPartner(input);
    await issuePartnerCookie(req,res,result);
    res.status(201).json({partner:result.partner});
  });
  router.post('/auth/demo',limit('partner-demo',10),async(req,res)=>{
    const input=demo.parse(req.body??{});
    const result=await createPartner({...input,restaurant_name:'Twiggy Demo Kitchen'},true);
    await issuePartnerCookie(req,res,result);
    res.status(201).json({partner:result.partner});
  });
  router.post('/auth/login',limit('partner-login',20),async(req,res)=>{
    const {email,password}=login.parse(req.body);
    const result=await loginPartner(email,password);
    await issuePartnerCookie(req,res,result);
    res.json({partner:result.partner});
  });
  router.post('/auth/logout',async(req,res)=>{
    empty.parse(req.body??{});
    await revokePartner(getPartnerCookie(req));
    res.clearCookie(cookieName,cookieOptions).json({ok:true});
  });
  router.use(requirePartner);
  router.get('/session',(req,res)=>res.json({partner:res.locals.partner}));
  router.get('/dashboard',async(req,res)=>res.json(await partnerDashboard(res.locals.partner.id)));
  router.patch('/menu/:id',limitWrite,async(req,res)=>{
    const item=await editPartnerMenu(res.locals.partner.id,id.parse(req.params.id),menuPatch.parse(req.body));
    res.json({item});
  });
  router.post('/orders/demo',limitWrite,async(req,res)=>{
    empty.parse(req.body??{});
    res.status(201).json({order:await createPartnerOrder(res.locals.partner.id)});
  });
  router.post('/orders/:id/status',limitWrite,async(req,res)=>{
    const {action}=orderAction.parse(req.body);
    res.json({order:await transitionPartnerOrder(res.locals.partner.id,id.parse(req.params.id),action)});
  });
  router.get('/orders/:id/receipt',async(req,res)=>{
    res.json({receipt:await partnerReceipt(res.locals.partner.id,id.parse(req.params.id))});
  });
  return router;
}
