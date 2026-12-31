/**
 * The settings a `.model` line may have, for each kind of device, as the bundled ngspice lists them itself
 * (its `devhelp` command). Written by a script: see tests/model-settings.test.ts, which compares them.
 */
export const MODEL_SETTINGS: Record<string, string> = {
  diode: "af area bv bv_max cj cj0 cjo cjp cjsw cta ctc cth0 ctp d eg fc fcs fv_max gap1 gap2 ib ibv id_max ik ikf ikr is isr isw js jsw jtun jtunsw keg kf level lm lp m mj mjsw n nbv nr ns ntun nz pb pd_max php pj rs rth0 tbv1 tcv te_max tlev tlevc tm1 tm2 tnom tpb tphp tref trs trs1 trs2 tt ttt1 ttt2 tvj var vb vj vjsw vrb wm wp xm xoi xom xp xti xtitun xw",
  bjt: "af bf br c2 c4 ccs cjc cje cjs cn csub ctc cte cts d eg fc gamma ib_max ibc ibe ic_max ik ikf ikr irb is isc ise iss itf kf mc me mjc mje mjs ms nc ne nf nk nkf npn nr ns pc pd_max pe pnp ps ptf qco quasimod rb rbm rc rco re rth0 subs tbf1 tbf2 tbr1 tbr2 te_max tf tikf1 tikf2 tikr1 tikr2 tirb1 tirb2 tis1 tis2 tisc1 tisc2 tise1 tise2 tiss1 tiss2 titf1 titf2 tlev tlevc tmjc1 tmjc2 tmje1 tmje2 tmjs1 tmjs2 tnc1 tnc2 tne1 tne2 tnf1 tnf2 tnom tnr1 tnr2 tns1 tns2 tr trb trb1 trb2 trc trc1 trc2 tre tre1 tre2 tref trm1 trm2 ttf1 ttf2 ttr1 ttr2 tvaf1 tvaf2 tvar1 tvar2 tvjc tvje tvjs va vaf var vb vbc_max vbe_max vce_max vg vjc vje vjs vo vtf xcjc xtb xtf xti",
  vbic: "afn ajc aje ajs art avc1 avc2 bfn bvbc bvbe bvce bvsub cbc0 cbco cbe0 cbeo ccso cjc cjcp cje cjep cth dear dtemp ea eaic eaie eais eanc eane eans eap ebbe fc gamm hrcf ibbe ibci ibcip ibcn ibcnp ibei ibeip iben ibenp ikf ikp ikr is isp isrr itf kfn mc me ms nbbe nci ncip ncn ncnp nei nen nf nfp nkf npn nr pc pe pnp ps qbm qc0 qco qtf rbi rbp rbx rci rcx re rs rth selft tavc td tf tnbbe tnf tnom tr tref tvbbe1 tvbbe2 v0 vbbe vbc_max vbcfwd vbe_max vbefwd vce_max vef ver vers vo vref vrt vsub_max vsubfwd vtf wbe wsp xii xikf xin xis xisr xrb xrbi xrbp xrbx xrc xrci xrcx xre xrs xtf xv0 xvo",
  jfet: "af b beta betatce bex cgd cgs eg fc gdsnoi is kf lambda n njf nlev pb pjf rd rs tcv tnom vt0 vto vtotc xti",
  jfet2: "acgam af beta cds cgd cgs delta fc hfe1 hfe2 hfeta hfg1 hfg2 hfgam ibd is kf lambda lfg1 lfg2 lfgam mvst mxi n njf p pb pjf q rd rs taud taug tnom vbd vbi ver vst vt0 vto xc xi z",
  mes: "af alpha b beta cgd cgs fc is kf lambda nmf pb pmf rd rs vt0 vto",
  mos1: "af cbd cbs cgbo cgdo cgso cj cjsw fc gamma gdsnoi is js kf kp lambda ld mj mjsw nlev nmos nss nsub pb phi pmos rd rs rsh tnom tox tpg u0 uo vt0 vto",
  mos2: "af cbd cbs cgbo cgdo cgso cj cjsw delta fc gamma gdsnoi is js kf kp lambda ld mj mjsw neff nfs nlev nmos nss nsub pb phi pmos rd rs rsh tnom tox tpg u0 ucrit uexp uo vmax vt0 vto xj",
  mos3: "af alpha cbd cbs cgbo cgdo cgso cj cjsw delta delvt0 delvto eta fc gamma gdsnoi input_delta is js kappa kf kp ld mj mjsw nfs nlev nmos nss nsub pb phi pmos rd rs rsh theta tnom tox tpg u0 uo vmax vt0 vto wd xd xj xl xw",
  mos6: "cbd cbs cgbo cgdo cgso cj cjsw fc gamma gamma1 is js kc kv lambda lambda0 lambda1 ld mj mjsw nc nmos nss nsub nv nvth pb phi pmos ps rd rs rsh sigma tnom tox tpg u0 uo vt0 vto",
  mos9: "af alpha cbd cbs cgbo cgdo cgso cj cjsw delta delvt0 delvto eta fc gamma input_delta is js kappa kf kp ld mj mjsw nfs nmos nss nsub pb phi pmos rd rs rsh theta tnom tox tpg u0 uo vmax vt0 vto wd xd xj xl xw",
  vdmos: "a af bex bv cgdmax cgdmin cgs cjo cthj derating eg fc ibv id_max idr_max is kf kp ksubthres lambda m mtriode mu n nbv pd_max phi rb rd rds rg rq rs rth_ext rthca rthjc subshift tcvth te_max texp0 texp1 theta tksubthres1 tksubthres2 tnom trb1 trb2 trd1 trd2 trg1 trg2 trs1 trs2 tt vdmos vdmosn vdmosp vds_max vgd_max vgdr_max vgs_max vgsr_max vj vq vth0 vto vtotc xti",
  switch: "roff ron sw vh vt",
  cswitch: "csw ih it roff ron",
  resistor: "af bv_max defw dlr dw ef kf l lf narrow r res rsh short tc1 tc1r tc2 tc2r tce tnom w wf",
  capacitor: "bv_max c cap capsw cj cjsw cox defl defw del di l narrow short tc1 tc2 thick tnom w",
  inductor: "csect dia ind l length mu nt tc1 tc2 tnom",
  ltra: "c compactabs compactrel g l len lininterp ltra mixedinterp nocontrol nosteplimit quadinterp r steplimit truncdontcut truncnr",
  urc: "cperl fmax isperl k rperl rsperl urc",
};
