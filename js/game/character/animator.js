// Procedural animation for the skinned player:
//  - spring-smoothed FK poses for the upper body (idle / walk / run / sprint / defend / shoot / dunk ...)
//  - two-bone IK that plants feet on the floor (stride driven by real speed) and puts hands on the ball
// Reads GameSim actor + ball state only, so CPU or networked players animate the same way.
import * as THREE from 'three';
import { BONES } from './rig.js';
import { formQuality } from '../sim.js';

const V = () => new THREE.Vector3();
const t1 = V(), t2 = V(), t3 = V(), t4 = V(), t5 = V(), t6 = V();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const eul = new THREE.Euler();
const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const lerp = (a, b, t) => a + (b - a) * t;

/** Rotate `bone` (minimal rotation) so the direction bone->child points along `dir` (world). */
function aim(bone, child, dir) {
  bone.getWorldPosition(t1); child.getWorldPosition(t2);
  t2.sub(t1).normalize();
  q1.setFromUnitVectors(t2, dir);
  bone.getWorldQuaternion(q2);
  q1.multiply(q2);                                  // desired world rotation
  bone.parent.getWorldQuaternion(q3).invert();
  bone.quaternion.copy(q3.multiply(q1));
  bone.updateMatrixWorld(true);
}

/** Classic two-bone IK (hip-knee-ankle / shoulder-elbow-wrist) with a pole to choose the bend direction. */
function twoBone(a, b, c, target, pole) {
  a.getWorldPosition(t3); b.getWorldPosition(t4); c.getWorldPosition(t5);
  const l1 = t3.distanceTo(t4), l2 = t4.distanceTo(t5);
  const toT = t6.copy(target).sub(t3);
  const dist = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(l1 + l2 - 1e-4, toT.length()));
  const dir = toT.normalize().clone();
  const p = pole.clone().sub(t3);
  let n = new THREE.Vector3().crossVectors(dir, p);
  if (n.lengthSq() < 1e-8) n.set(1, 0, 0);
  n.normalize();
  const bend = new THREE.Vector3().crossVectors(n, dir).normalize();
  const cosA = Math.max(-1, Math.min(1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist)));
  const A = Math.acos(cosA);
  const upperDir = dir.clone().multiplyScalar(Math.cos(A)).addScaledVector(bend, Math.sin(A)).normalize();
  aim(a, b, upperDir);
  const elbow = t3.clone().addScaledVector(upperDir, l1);
  const reachPoint = t3.clone().addScaledVector(dir, dist);
  aim(b, c, reachPoint.sub(elbow).normalize());
}

export class CharacterAnimator {
  constructor(char, player) {
    this.c = char; this.b = char.bones; this.d = char.dims;
    this.lefty = player.hand === 'Left';
    this.phase = 0; this.time = 0;
    this.fk = Object.fromEntries(BONES.map(n => [n, new THREE.Quaternion()]));
    this.hipsBind = this.b.hips.position.clone();
    this.hipsOff = new THREE.Vector3();
    this.speed = 0;
    this.feet = { L: null, R: null };
    this.ikW = { L: 0, R: 0 };
    this.wasGround = true; this.sinceLand = 9;
    this.lastShotRelease = -9;
    this.dribbleHit = 0;
  }

  update(actor, ball, dt) {
    const { b, d } = this, H = d.H;
    const root = this.c.root;
    this.time += dt;
    root.position.set(actor.pos.x, actor.pos.y, actor.pos.z);
    // package flair: 360 spins and reverse dunks/layups turn the body (visual only)
    const pa = actor.action;
    let yawOff = 0;
    if (pa && (pa.type === 'dunk' || pa.type === 'layup')) {
      const k = Math.max(0, Math.min(1, (pa.t - (pa.gatherT || 0)) / (pa.tApex || 0.4)));
      const sm = k * k * (3 - 2 * k);
      if (pa.pkg === '360') yawOff = Math.PI * 2 * sm;
      if (pa.pkg === 'reverse') yawOff = Math.PI * Math.min(1, sm * 1.4);
    }
    this.yawOff = lerp(this.yawOff || 0, yawOff, yawOff ? 1 : damp(6, dt));
    if (!pa && Math.abs(this.yawOff) > 3) this.yawOff = 0; // finished a full spin: snap back to 0 (same angle)
    root.rotation.set(0, actor.facing + this.yawOff, 0);

    // ---- state ----
    const vx = actor.vel.x, vz = actor.vel.z;
    const rawSpeed = Math.hypot(vx, vz);
    this.speed = lerp(this.speed, rawSpeed, damp(10, dt));
    const sp = this.speed;
    const sf = Math.sin(actor.facing), cf = Math.cos(actor.facing);
    const localFwd = vx * sf + vz * cf, localLeft = vx * cf - vz * sf; // +x local = character's left
    const ground = actor.onGround;
    if (ground && !this.wasGround) this.sinceLand = 0;
    this.wasGround = ground;
    this.sinceLand += dt;
    const act = actor.action;
    const defend = !!actor.defending;
    const hasBall = actor.hasBall;
    const move = smooth(0.15, 0.9, sp);
    const run = smooth(2.2, 4.6, sp);
    const sprint = smooth(5.2, 7, sp);
    const freq = sp < 0.1 ? 1 : Math.max(1.1, 0.95 + sp * 0.21) * (defend ? 1.3 : 1);
    this.phase += dt * Math.PI * 2 * freq * (ground ? 1 : 0.2);
    const ph = this.phase;
    const domR = !this.lefty; // dominant hand is the right (R bones) unless lefty
    const SH = domR ? 'R' : 'L', OFF = domR ? 'L' : 'R';
    const sideSign = (s) => (s === 'L' ? 1 : -1); // L bones are on +x

    // ---- FK targets (euler x,y,z) ----
    const T = {};
    for (const n of BONES) T[n] = [0, 0, 0];
    const breathe = Math.sin(this.time * 1.7) * 0.02 * (1 - move);
    let hipsY = -0.004 * H, hipsZ = 0;
    // locomotion
    const bob = (0.012 + 0.018 * run) * H * move * (0.5 - 0.5 * Math.cos(2 * ph));
    hipsY -= (0.012 * move + 0.03 * run) * H + bob;
    T.hips[1] = -0.13 * Math.sin(ph) * move;
    T.hips[2] = 0.04 * Math.sin(ph) * move * (1 - run);
    T.spine[0] = 0.04 + 0.1 * run + 0.06 * sprint;
    T.chest[0] = breathe + 0.03 * run;
    T.chest[1] = 0.11 * Math.sin(ph) * move;
    const armAmp = lerp(0.3, 0.75, run) * move;
    T.upperL = [armAmp * Math.sin(ph), 0, 0.1 + 0.04 * (1 - move)];
    T.upperR = [-armAmp * Math.sin(ph), 0, -0.1 - 0.04 * (1 - move)];
    T.foreL = [-(0.2 + 0.3 * move + 1.0 * run) - 0.15 * Math.max(0, -Math.sin(ph)) * run, 0, 0];
    T.foreR = [-(0.2 + 0.3 * move + 1.0 * run) - 0.15 * Math.max(0, Math.sin(ph)) * run, 0, 0];
    T.handL = [-0.1, 0, 0]; T.handR = [-0.1, 0, 0];
    // idle weight shift
    if (move < 0.5) { const s = Math.sin(this.time * 0.6); T.hips[2] += 0.025 * s; T.spine[2] = -0.02 * s; }

    // with the ball: athletic dribble stance + arm bar
    // which hand is dribbling (it switches on crossovers etc.)
    let dh = actor.dribbleHand ?? (domR ? 1 : -1);
    if (act && act.type === 'move') { const k = act.t / act.dur; const sw = act.switched || k >= 0.5; dh = sw && ['cross', 'btl', 'btb'].includes(act.move) ? -act.startHand : act.startHand; }
    const DH = dh > 0 ? 'R' : 'L', DO = DH === 'R' ? 'L' : 'R';
    const moving = act && act.type === 'move';
    if (hasBall && (!act || moving)) {
      hipsY -= 0.022 * H * (1 - run * 0.5);
      T.spine[0] += 0.12;
      T['upper' + DO] = [-0.55, 0, sideSign(DO) * 0.35];
      T['fore' + DO] = [-1.1, 0, 0];
    }
    if (moving) {
      const k = Math.min(1, act.t / act.dur);
      const q = 0.65 + 0.35 * (actor.prof?.handle ?? 0.5); // better handlers sell it harder and lower
      const arc = Math.sin(k * Math.PI);
      hipsY -= 0.05 * H * q;
      T.spine[0] += 0.18 * q;
      switch (act.move) {
        case 'cross': // low snap across the body: hips drop and shift, shoulders swing, off arm swings through
          hipsY -= 0.03 * H * arc * q;
          T.hips[2] = -dh * 0.16 * arc * q; T.chest[1] = dh * 0.32 * arc * q; T.head[1] = -dh * 0.15 * arc;
          T['upper' + DH] = [-0.35, 0, sideSign(DH) * (0.25 + 0.5 * arc)]; T['fore' + DH] = [-0.6, 0, 0];
          break;
        case 'btl': // deep, wide crouch, ball goes through the legs
          hipsY -= 0.06 * H * arc * q; T.spine[0] += 0.12 * arc;
          T.hips[2] = -dh * 0.08 * arc; T.chest[1] = dh * 0.12 * arc;
          T['upper' + DH] = [-0.15 + 0.3 * arc, 0, sideSign(DH) * 0.15]; T['fore' + DH] = [-0.35, 0, 0];
          break;
        case 'btb': // ball hand wraps behind the hips, chest turns away from the defender
          T['upper' + DH] = [0.75 * arc, 0, sideSign(DH) * (0.2 + 0.25 * arc)]; T['fore' + DH] = [-0.9 * arc, 0, 0];
          T.chest[1] = -dh * 0.22 * arc * q; T.hips[2] = dh * 0.06 * arc;
          break;
        case 'hesi': // sell the stop: stand up, head up, ball high — then dip and go
          if (k < 0.45) { hipsY += 0.05 * H * q; T.spine[0] = 0.0; T.head[0] = -0.14; T.chest[0] = -0.05; }
          else { const g = (k - 0.45) / 0.55; T.spine[0] += 0.25 * Math.sin(g * Math.PI) * q; hipsY -= 0.04 * H * Math.sin(g * Math.PI); }
          break;
        case 'stepback': // push back off the front foot: small hop, lean back, chest to the rim
          hipsY += 0.06 * H * Math.sin(Math.min(1, k / 0.6) * Math.PI) * q;
          T.spine[0] = -0.12; T.chest[0] = -0.06; T['upper' + DO] = [-0.9, 0, sideSign(DO) * 0.3];
          break;
        case 'euro': { // ball gathered at the chest, body sways one way then lunges the other
          const side = (k < 0.42 ? 1 : -1) * (act.euroSide ?? 1);
          const sway = Math.sin(Math.min(1, k < 0.42 ? k / 0.42 : (k - 0.42) / 0.58) * Math.PI);
          hipsY -= 0.05 * H * sway * q; T.hips[2] = -side * 0.14 * sway; T.chest[1] = side * 0.25 * sway; T.head[1] = side * 0.2 * sway;
          for (const s2 of ['L', 'R']) { T['upper' + s2] = [-0.75, 0, sideSign(s2) * 0.2]; T['fore' + s2] = [-1.0, 0, 0]; }
          break;
        }
        case 'spin': // shoulders lead the turn, ball tucked to the hip, off arm sealing the defender
          T.chest[1] = act.spinDir * 0.35 * arc; T.head[1] = act.spinDir * 0.25 * arc;
          hipsY -= 0.03 * H * arc;
          T['upper' + DH] = [0.1, 0, sideSign(DH) * 0.25]; T['fore' + DH] = [-0.8, 0, 0];
          T['upper' + DO] = [-0.4, 0, sideSign(DO) * (0.6 + 0.4 * arc)]; T['fore' + DO] = [-0.6, 0, 0];
          break;
      }
    }
    // ankles broken: stumble backwards, arms flailing
    // posting up: low, wide, back into the defender, off arm barred behind to hold him off
    if (actor.posting && hasBall && !act) {
      hipsY -= 0.08 * H; T.spine[0] += 0.28; T.chest[0] += 0.05;
      T['upper' + DO] = [0.55, 0, sideSign(DO) * 0.75]; T['fore' + DO] = [-0.7, 0, 0];
    }
    if (moving && ['dropstep', 'postspin', 'shimmy'].includes(act.move)) {
      const k = Math.min(1, act.t / act.dur), arc = Math.sin(k * Math.PI);
      if (act.move === 'dropstep') { hipsY -= 0.07 * H * arc; T.chest[1] = 0.3 * arc; T['upper' + DO] = [0.3, 0, sideSign(DO) * 0.8]; }
      if (act.move === 'postspin') { hipsY -= 0.04 * H * arc; T.chest[1] = act.spinDir * 0.35 * arc; T['upper' + DO] = [-0.4, 0, sideSign(DO) * 0.9]; }
      if (act.move === 'shimmy') { hipsY += 0.04 * H * arc; T.chest[0] = -0.12 * arc; T.head[0] = -0.2 * arc; for (const s2 of ['L', 'R']) T['upper' + s2] = [-1.1 * arc, 0, sideSign(s2) * 0.2]; }
    }
    // steal attempt: lunge and swipe low at the ball with the lead hand
    if (actor.reachT > 0 && !hasBall) {
      const r = Math.sin(Math.min(1, (0.32 - actor.reachT) / 0.32) * Math.PI);
      const RH = domR ? 'R' : 'L';
      hipsY -= 0.06 * H * r; T.spine[0] += 0.35 * r;
      T['upper' + RH] = [-1.25 * r, 0, sideSign(RH) * 0.15]; T['fore' + RH] = [-0.15, 0, 0];
    }
    // jumping on defense: both hands straight up to contest / block
    if (!hasBall && !actor.onGround && !act) {
      for (const s2 of ['L', 'R']) { T['upper' + s2] = [-2.9, 0, sideSign(s2) * 0.12]; T['fore' + s2] = [-0.1, 0, 0]; }
    }
    if (actor.stumble > 0) {
      const postered = !!actor.postered;
      if (postered) {
        // posterized: knocked flat onto his backside, arms thrown back, head turned away
        hipsY -= 0.36 * H;
        T.spine[0] = -0.75; T.chest[0] = -0.25; T.head[0] = 0.35;
        for (const s of ['L', 'R']) { T['upper' + s] = [0.5, 0, sideSign(s) * 0.9]; T['fore' + s] = [-0.4, 0, 0]; }
      } else {
        hipsY -= 0.12 * H;
        T.spine[0] = -0.3; T.chest[0] = -0.1;
        for (const s of ['L', 'R']) { T['upper' + s] = [-0.6 + 0.4 * Math.sin(this.time * 14), 0, sideSign(s) * 1.3]; T['fore' + s] = [-0.3, 0, 0]; }
      }
    }
    // defense: low, wide, hands active
    if (defend) {
      hipsY -= 0.085 * H;
      T.spine[0] += 0.3; T.chest[0] += 0.05;
      if (!hasBall) {
        for (const s of ['L', 'R']) {
          T['upper' + s] = [-0.45 + 0.1 * Math.sin(this.time * 3 + (s === 'L' ? 0 : 1.5)), 0, sideSign(s) * 1.0];
          T['fore' + s] = [-0.75, 0, 0];
          T['hand' + s] = [-0.4, 0, 0];
        }
      }
    }
    // setting a screen: feet wide and planted, low, arms crossed over the chest
    if (act && act.type === 'screen') {
      hipsY -= 0.06 * H;
      T.spine[0] = 0.08; T.chest[0] = 0.04; T.hips[1] = 0; T.chest[1] = 0;
      for (const s of ['L', 'R']) {
        T['upper' + s] = [-0.95, 0, sideSign(s) * 0.12];
        T['fore' + s] = [-1.75, sideSign(s) * 0.5, 0];
        T['hand' + s] = [0, 0, 0];
      }
    }
    // just landed from a jumper: hold the follow-through for a beat (longer and cleaner for good shooters)
    if (!act && !hasBall && this.time - (this.shotRelT ?? -9) < 0.25 + 0.3 * (this.formQ ?? 0.5)) {
      const fq = this.formQ ?? 0.5, ugly = 1 - fq;
      T['upper' + SH] = [-2.35 - 0.45 * fq, 0, -sideSign(SH) * (0.06 + 0.25 * ugly)];
      T['fore' + SH] = [-0.55 + 0.45 * fq, 0, 0];
      T['hand' + SH] = [0.35 + 0.85 * fq, 0, 0];
      T['upper' + OFF] = [-1.4 - 0.85 * fq, 0, sideSign(OFF) * (0.4 + 0.3 * ugly)];
      T['fore' + OFF] = [-0.45 - 0.5 * ugly, 0, 0];
    }
    // in the air without an action: arms up (rebound / celebration)
    if (!ground && !act && !hasBall) {
      for (const s of ['L', 'R']) { T['upper' + s] = [-2.6, 0, sideSign(s) * 0.25]; T['fore' + s] = [-0.25, 0, 0]; }
    }
    // landing absorb
    if (this.sinceLand < 0.3 && ground) hipsY -= 0.07 * H * (1 - this.sinceLand / 0.3);

    // actions
    this.dunkPhase = null;
    let ikWant = { L: 0, R: 0 };
    let footMode = 'stride';
    if (hasBall && (!act || moving)) { ikWant[DH] = 1; }
    if (act) {
      const type = act.type;
      if (type === 'jumpshot' || type === 'freethrow') {
        // form quality from shooting ratings: 1 = textbook (square, elbow under the ball, high release,
        // full follow-through held) … 0 = ugly (twisted, elbow flared, low push, short arm, guide hand drops)
        const fq = this.formQ = formQuality(actor.data, act.kind);
        const ugly = 1 - fq;
        if (!act.released) {
          ikWant.L = ikWant.R = 1;
          if (!act.jumped) { hipsY -= (0.07 + 0.03 * ugly) * H; T.spine[0] += 0.08 + 0.08 * ugly; }
          T.chest[1] += sideSign(SH) * 0.28 * ugly;       // poor shooters turn their shoulders sideways
          T.spine[2] += sideSign(SH) * 0.06 * ugly;        // …and lean
          T.head[0] = -0.15 - 0.05 * fq;
        } else {
          this.shotRelT = this.time; // remember: the follow-through is held a moment after landing too
          // follow-through: great shooters fully extend, snap the wrist ("gooseneck") and hold it with the guide
          // hand up; poor shooters short-arm it, flick less, and the guide hand falls away
          T['upper' + SH] = [-2.35 - 0.45 * fq, 0, -sideSign(SH) * (0.06 + 0.25 * ugly)];
          T['fore' + SH] = [-0.55 + 0.45 * fq, 0, 0];
          T['hand' + SH] = [0.35 + 0.85 * fq, 0, 0];
          T['upper' + OFF] = [-1.4 - 0.85 * fq, 0, sideSign(OFF) * (0.4 + 0.3 * ugly)];
          T['fore' + OFF] = [-0.45 - 0.5 * ugly, 0, 0];
          T.chest[1] += sideSign(SH) * 0.22 * ugly;
          T.spine[2] += sideSign(SH) * 0.08 * ugly;
          T.head[0] = -0.2;
          // a bad shooter's legs kick out a bit in the air
          if (!ground && ugly > 0.35) { T['thigh' + OFF] = [-0.25 * ugly, 0, sideSign(OFF) * 0.25 * ugly]; T['shin' + OFF] = [0.5 * ugly, 0, 0]; }
        }
        footMode = ground ? 'planted' : 'shotAir';
      } else if (type === 'layup' || type === 'dunk') {
        const oneHand = type === 'dunk' && ['tomahawk', 'windmill', 'reverse'].includes(act.pkg);
        if (type === 'dunk') {
          // ---- a real dunk: load → explode up with a knee drive → (great dunkers arch and cock it back) →
          //      throw it down → hang on the rim → drop ----
          const dq = act.dq ?? 0.5, ft = act.t - (act.gatherT || 0), k = Math.max(0, Math.min(1, ft / (act.tApex || 0.4)));
          const hangLeft = act.released && act.hang ? act.hang - (act.t - (act.relT ?? act.t)) : -1;
          this.dunkPhase = ft < 0 ? 'load' : !act.released ? 'rise' : hangLeft > 0 ? 'hang' : 'drop';
          if (this.dunkPhase === 'load') {
            hipsY -= (0.1 + 0.05 * dq) * H; T.spine[0] = 0.35; T.chest[0] = 0.1; T.head[0] = -0.15;
            ikWant[SH] = 1; ikWant[OFF] = 1;                       // two hands on the ball at the chest
          } else if (this.dunkPhase === 'rise') {
            ikWant[SH] = 1; ikWant[OFF] = oneHand ? 0 : 1;
            if (oneHand) T['upper' + OFF] = [-1.1 + 0.4 * k, 0, sideSign(OFF) * 0.9];   // free arm out for balance
            // body: drive up, then arch back at the top (more for great dunkers), chin up to the rim
            const top = k > 0.45 ? (k - 0.45) / 0.55 : 0;
            T.spine[0] = 0.18 - (0.18 + 0.32 * dq) * top; T.chest[0] = 0.05 - 0.15 * dq * top;
            T.head[0] = -0.3 - 0.1 * dq;
          } else if (this.dunkPhase === 'hang') {
            // hanging on the rim: arms up holding it, body hanging straight, legs swinging a little
            ikWant[SH] = 1; ikWant[OFF] = oneHand && dq < 0.5 ? 0 : 1;
            if (!ikWant[OFF]) { T['upper' + OFF] = [-0.6, 0, sideSign(OFF) * 0.7]; T['fore' + OFF] = [-0.9, 0, 0]; }
            T.spine[0] = 0.06; T.chest[0] = -0.05; T.head[0] = 0.1;
          } else {
            // let go: arms come down, ready to land
            T['upper' + SH] = [-1.9, 0, -sideSign(SH) * 0.3]; T['fore' + SH] = [-0.4, 0, 0];
            T['upper' + OFF] = [-1.6, 0, sideSign(OFF) * 0.45]; T['fore' + OFF] = [-0.5, 0, 0];
            T.spine[0] = 0.12; T.head[0] = -0.05;
          }
          footMode = this.dunkPhase === 'load' ? 'planted' : ground ? 'planted' : this.dunkPhase === 'rise' ? 'dunkRise' : this.dunkPhase === 'hang' ? 'dunkHang' : 'dunk';
        } else if (!act.released) { ikWant[SH] = 1; ikWant[OFF] = 0.6; }
        else {
          T['upper' + SH] = [type === 'dunk' ? -2.95 : -2.7, 0, -sideSign(SH) * 0.1];
          T['fore' + SH] = [-0.1, 0, 0];
          T['hand' + SH] = [type === 'dunk' ? -0.6 : 0.8, 0, 0];
          T['upper' + OFF] = type === 'dunk' ? [-1.2, 0, sideSign(OFF) * 0.6] : [-1.4, 0, sideSign(OFF) * 0.3];
          T['fore' + OFF] = [-0.8, 0, 0];
        }
        if (type !== 'dunk') { T.spine[0] = 0.02; T.head[0] = -0.25; footMode = ground ? 'planted' : type; }
      }
    }
    // keep the head level and looking ahead
    T.head[0] += -(T.spine[0] + T.chest[0]) * 0.75;
    T.neck[0] = 0.04;
    // shoulders shrug when the arms go overhead
    for (const s of ['L', 'R']) {
      const up = Math.max(0, -T['upper' + s][0] - 1.2);
      T['clav' + s][2] = sideSign(s) * 0.12 * up;
    }

    // ---- apply FK with spring smoothing ----
    // higher-rated handlers snap between poses faster (more responsive); low-rated ones look a bit sluggish
    const resp = 0.75 + 0.5 * (actor.prof?.handle ?? 0.5);
    const k = damp((act ? 22 : 14) * resp, dt);
    for (const n of BONES) {
      q1.setFromEuler(eul.set(T[n][0], T[n][1], T[n][2]));
      this.fk[n].slerp(q1, k);
      b[n].quaternion.copy(this.fk[n]);
    }
    this.hipsOff.y = lerp(this.hipsOff.y, hipsY, damp(act ? 20 : 12, dt));
    this.hipsOff.z = lerp(this.hipsOff.z, hipsZ, damp(12, dt));
    b.hips.position.copy(this.hipsBind).add(this.hipsOff);
    // legs start from the bind pose; IK places them
    for (const n of ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']) b[n].quaternion.identity();
    root.updateMatrixWorld(true);

    // ---- feet (root-local targets -> world) ----
    const legLen = d.T + d.S;
    const hipLocalY = d.hipY + this.hipsOff.y;
    const stride = sp > 0.05 ? Math.min(1.9, sp / freq) * (defend ? 0.7 : 1) : 0;
    const dirL = sp > 0.05 ? new THREE.Vector2(localLeft, localFwd).normalize() : new THREE.Vector2(0, 1);
    const footTarget = (s) => {
      const side = sideSign(s);
      const off = s === 'L' ? 0 : Math.PI;
      const wide = defend ? 0.16 * H : (hasBall ? 0.115 * H : 0.095 * H);
      let x = side * wide, z = (s === 'L' ? 0.025 : -0.015) * H * (1 - move), y = d.ankleY;
      if (defend && !hasBall) z += (s === 'L' ? 0.06 : -0.03) * H;
      if (footMode === 'stride' || footMode === 'planted') {
        const sw = Math.sin(ph + off), cw = Math.cos(ph + off);
        // body-relative foot travel: a real stride is long, but the feet only reach ~±0.4 leg lengths from the hips
        const a = footMode === 'planted' ? 0 : Math.min(0.24 * stride, 0.36 * legLen) * move;
        x += dirL.x * a * sw; z += dirL.y * a * sw;
        const lift = (0.045 + 0.13 * run) * H * move * (footMode === 'planted' ? 0 : 1);
        y += lift * Math.pow(Math.max(0, cw), 1.2);
        z -= dirL.y * lift * 0.5 * Math.max(0, cw) * run; // heel kicks up behind when sprinting
      }
      if (!ground) {
        // hanging under the hips while airborne
        const tuck = footMode === 'dunk' ? 0.35 : footMode === 'layup' ? (s === SH ? 0.12 : 0.5) : footMode === 'shotAir' ? 0.06 : 0.2;
        y = hipLocalY - legLen * (1 - tuck);
        z = footMode === 'layup' && s !== SH ? 0.16 * H : footMode === 'dunk' ? -0.05 * H : 0.02 * H;
        if (footMode === 'layup' && s === SH) z = -0.08 * H;
        x = side * 0.085 * H;
        const dq = act?.dq ?? 0.5;
        if (footMode === 'dunkRise') {
          // knee drive: the lead (non-shooting-side) knee comes up hard, the takeoff leg trails behind
          const lead = s === OFF;
          y = hipLocalY - legLen * (lead ? 0.5 - 0.08 * dq : 0.82);
          z = lead ? (0.13 + 0.05 * dq) * H : -(0.12 + 0.1 * dq) * H;
        } else if (footMode === 'dunkHang') {
          // hanging from the rim: legs below, knees soft, a little swing
          const sw = Math.sin(this.time * 7) * 0.04 * H * (0.5 + dq);
          y = hipLocalY - legLen * 0.9; z = (s === SH ? 0.02 : 0.05) * H + sw; x = side * 0.07 * H;
        }
      }
      return new THREE.Vector3(x, y, z);
    };
    for (const s of ['L', 'R']) {
      const want = footTarget(s);
      if (!this.feet[s]) this.feet[s] = want.clone();
      this.feet[s].lerp(want, damp(ground ? 30 : 14, dt));
      const target = this.feet[s].clone().applyMatrix4(root.matrixWorld);
      const thigh = b['thigh' + s], shin = b['shin' + s], foot = b['foot' + s];
      thigh.getWorldPosition(t5);
      const pole = t5.clone().add(new THREE.Vector3(sideSign(s) * 0.15, 0, 1).applyQuaternion(root.quaternion));
      twoBone(thigh, shin, foot, target, pole);
      // keep the foot flat (slight toe-off while swinging)
      const pitch = ground ? -0.25 * Math.max(0, Math.cos(ph + (s === 'L' ? 0 : Math.PI))) * move : 0.35;
      q1.setFromEuler(eul.set(pitch, 0, 0));
      q2.copy(root.quaternion).multiply(q1);
      foot.parent.getWorldQuaternion(q3).invert();
      foot.quaternion.copy(q3.multiply(q2));
      foot.updateMatrixWorld(true);
    }

    // ---- hands to the ball ----
    for (const s of ['L', 'R']) this.ikW[s] = lerp(this.ikW[s], ikWant[s], damp(act ? 25 : 12, dt));
    if (ball && (this.ikW.L > 0.01 || this.ikW.R > 0.01)) {
      const bp = new THREE.Vector3(ball.pos.x, ball.pos.y, ball.pos.z);
      const fwd = new THREE.Vector3(sf, 0, cf), left = new THREE.Vector3(cf, 0, -sf);
      const R = 0.12;
      for (const s of ['L', 'R']) {
        const w = this.ikW[s];
        if (w < 0.01) continue;
        let target;
        const shooting = act && !act.released && (act.type === 'jumpshot' || act.type === 'freethrow');
        if (this.dunkPhase === 'hang' && act?.type === 'dunk' && act.hx != null) {
          // grab the front of the rim: hands a shoulder-width apart on the near side
          const hx = act.hx, hz = act.hz, rimY = 3.048;
          const tx = actor.pos.x - hx, tz = actor.pos.z - hz, tl = Math.hypot(tx, tz) || 1;
          const front = new THREE.Vector3(hx + tx / tl * 0.21, rimY - 0.02, hz + tz / tl * 0.21);
          const across = new THREE.Vector3(-tz / tl, 0, tx / tl);
          const target = front.clone().addScaledVector(across, (s === 'L' ? 1 : -1) * 0.13 * (act.pkg === 'twohand' ? 1 : 0.8));
          const up = b['upper' + s], fo = b['fore' + s], ha = b['hand' + s];
          up.getWorldPosition(t5);
          const fkU = up.quaternion.clone(), fkF = fo.quaternion.clone();
          twoBone(up, fo, ha, target, t5.clone().addScaledVector(fwd, -0.3).add(new THREE.Vector3(0, -0.4, 0)));
          up.quaternion.copy(fkU.slerp(up.quaternion, w)); fo.quaternion.copy(fkF.slerp(fo.quaternion, w));
          up.updateMatrixWorld(true);
          continue;
        }
        const fq = shooting ? (this.formQ ?? 0.5) : 0.5;
        if (act && !act.released && act.type !== 'move') {
          if (s === SH) target = bp.clone().addScaledVector(fwd, -R * 0.8).add(new THREE.Vector3(0, -R * 0.55, 0));
          // guide hand: on the side of the ball for good shooters; creeping onto the front ("thumbing it") for poor ones
          else target = bp.clone().addScaledVector(left, sideSign(s) * R * (0.7 + 0.35 * fq)).addScaledVector(fwd, -R * 0.5 * (1 - fq));
        } else {
          // dribble: palm rides the top of the ball, but the hand never dips below mid-thigh
          const minY = actor.pos.y + 0.4 * H;
          target = bp.clone().add(new THREE.Vector3(0, R + 0.015, 0));
          if (target.y < minY) target.y = minY;
        }
        const up = b['upper' + s], fo = b['fore' + s], ha = b['hand' + s];
        // save FK, solve IK, blend
        const fkU = up.quaternion.clone(), fkF = fo.quaternion.clone();
        up.getWorldPosition(t5);
        // elbow direction: a good shooter's shooting elbow sits under the ball, pointing at the rim;
        // a poor shooter's flares out to the side ("chicken wing")
        const pole = shooting && s === SH
          ? t5.clone().addScaledVector(fwd, 0.5 * fq - 0.1).addScaledVector(left, sideSign(s) * (0.15 + 0.85 * (1 - fq))).add(new THREE.Vector3(0, -0.6, 0))
          : t5.clone().addScaledVector(fwd, -0.4).addScaledVector(left, sideSign(s) * 0.5).add(new THREE.Vector3(0, -0.3, 0));
        twoBone(up, fo, ha, target, pole);
        up.quaternion.copy(fkU.slerp(up.quaternion, w));
        fo.quaternion.copy(fkF.slerp(fo.quaternion, w));
        up.updateMatrixWorld(true);
        // palm faces the ball: point the hand toward the target
        if (!act || !act.released || act.type === 'move') { const hd = new THREE.Quaternion(); ha.quaternion.slerp(hd.setFromEuler(eul.set(s === SH && act ? 0.6 : -0.3, 0, 0)), w * 0.6); }
      }
    }
    root.updateMatrixWorld(true);
    // a Mixamo body (if this player has one) copies the finished pose
    this.c.mixamoBody?.sync();
  }
}
