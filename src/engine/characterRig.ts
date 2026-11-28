import * as THREE from 'three';

export interface CharacterRigOptions {
  coatColor: number;
  trouserColor: number;
  skinColor?: number;
  hairColor?: number;
  heightScale?: number;
  hasBackpack?: boolean;
  hasScarf?: boolean;
  shadowTexture?: THREE.Texture;
}

export interface ArticulatedCharacter {
  group: THREE.Group;
  updateAnimation: (dt: number, speed: number, seated: boolean, crouched: boolean, timeSec: number) => void;
  dispose: () => void;
}

export function createCharacterRig(opts: CharacterRigOptions): ArticulatedCharacter {
  const group = new THREE.Group();
  const scale = opts.heightScale ?? 1.0;
  group.scale.setScalar(scale);

  const disposables: Array<{ dispose: () => void }> = [];

  const coatMat = new THREE.MeshLambertMaterial({ color: opts.coatColor });
  const trouserMat = new THREE.MeshLambertMaterial({ color: opts.trouserColor });
  const skinMat = new THREE.MeshLambertMaterial({ color: opts.skinColor ?? 0xd8a882 });
  const hairMat = new THREE.MeshLambertMaterial({ color: opts.hairColor ?? 0x26201d });
  const shoeMat = new THREE.MeshLambertMaterial({ color: 0x1d2025 });
  const detailMat = new THREE.MeshLambertMaterial({ color: 0x1c1e22 });
  disposables.push(coatMat, trouserMat, skinMat, hairMat, shoeMat, detailMat);

  if (opts.shadowTexture) {
    const shGeo = new THREE.PlaneGeometry(0.84, 0.84);
    const shMat = new THREE.MeshBasicMaterial({
      map: opts.shadowTexture,
      transparent: true,
      depthWrite: false,
    });
    const shMesh = new THREE.Mesh(shGeo, shMat);
    shMesh.rotation.x = -Math.PI / 2;
    shMesh.position.y = 0.03;
    group.add(shMesh);
    disposables.push(shGeo, shMat);
  }

  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.88;
  group.add(torsoGroup);

  const pelvisGeo = new THREE.CylinderGeometry(0.145, 0.155, 0.18, 10);
  const pelvis = new THREE.Mesh(pelvisGeo, trouserMat);
  pelvis.position.y = 0.05;
  pelvis.scale.set(1.18, 1, 0.78);
  torsoGroup.add(pelvis);

  const jacketGeo = new THREE.CylinderGeometry(0.175, 0.165, 0.46, 12);
  const jacket = new THREE.Mesh(jacketGeo, coatMat);
  jacket.position.y = 0.32;
  jacket.scale.set(1.16, 1, 0.74);
  torsoGroup.add(jacket);

  const shoulderGeo = new THREE.CapsuleGeometry(0.11, 0.24, 4, 10);
  const shoulders = new THREE.Mesh(shoulderGeo, coatMat);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.position.y = 0.51;
  shoulders.scale.set(0.85, 1, 0.82);
  torsoGroup.add(shoulders);

  const neckGeo = new THREE.CylinderGeometry(0.052, 0.06, 0.1, 8);
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.y = 0.59;
  torsoGroup.add(neck);
  disposables.push(pelvisGeo, jacketGeo, shoulderGeo, neckGeo);

  if (opts.hasBackpack) {
    const bagMat = new THREE.MeshLambertMaterial({ color: 0x2f3b35 });
    const bagGeo = new THREE.CapsuleGeometry(0.11, 0.2, 4, 8);
    const bag = new THREE.Mesh(bagGeo, bagMat);
    bag.position.set(0, 0.34, 0.15);
    bag.scale.set(1.15, 1, 0.65);
    torsoGroup.add(bag);
    disposables.push(bagMat, bagGeo);
  }

  if (opts.hasScarf) {
    const scarfMat = new THREE.MeshLambertMaterial({ color: 0xc28f66 });
    const scarfGeo = new THREE.TorusGeometry(0.105, 0.038, 6, 12);
    const scarf = new THREE.Mesh(scarfGeo, scarfMat);
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 0.57;
    torsoGroup.add(scarf);
    disposables.push(scarfMat, scarfGeo);
  }

  // Tête naturelle + chevelure + regard discret (tournée vers -Z)
  const headGroup = new THREE.Group();
  headGroup.position.y = 0.72;
  torsoGroup.add(headGroup);

  const craniumGeo = new THREE.SphereGeometry(0.118, 12, 10);
  const cranium = new THREE.Mesh(craniumGeo, skinMat);
  cranium.scale.set(0.92, 1.12, 0.98);
  headGroup.add(cranium);

  const hairGeo = new THREE.SphereGeometry(0.124, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const hair = new THREE.Mesh(hairGeo, hairMat);
  hair.scale.set(0.94, 1.12, 1.02);
  hair.rotation.x = 0.18;
  hair.position.set(0, 0.015, 0.01);
  headGroup.add(hair);

  const eyeGeo = new THREE.SphereGeometry(0.013, 6, 6);
  const eyeL = new THREE.Mesh(eyeGeo, detailMat);
  eyeL.position.set(-0.038, 0.015, -0.104);
  const eyeR = new THREE.Mesh(eyeGeo, detailMat);
  eyeR.position.set(0.038, 0.015, -0.104);
  headGroup.add(eyeL, eyeR);
  disposables.push(craniumGeo, hairGeo, eyeGeo);

  const sleeveGeo = new THREE.CapsuleGeometry(0.048, 0.36, 4, 8);
  const handGeo = new THREE.SphereGeometry(0.042, 8, 8);
  disposables.push(sleeveGeo, handGeo);

  const makeArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.22, 0.5, 0);
    const armMesh = new THREE.Mesh(sleeveGeo, coatMat);
    armMesh.position.y = -0.21;
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.44;
    pivot.add(armMesh, hand);
    torsoGroup.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  const thighGeo = new THREE.CapsuleGeometry(0.068, 0.34, 4, 8);
  const calfGeo = new THREE.CapsuleGeometry(0.054, 0.32, 4, 8);
  const shoeGeo = new THREE.CapsuleGeometry(0.052, 0.12, 4, 8);
  disposables.push(thighGeo, calfGeo, shoeGeo);

  const makeLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.098, 0.84, 0);
    const thigh = new THREE.Mesh(thighGeo, trouserMat);
    thigh.position.y = -0.2;
    const calf = new THREE.Mesh(calfGeo, trouserMat);
    calf.position.y = -0.56;
    const shoe = new THREE.Mesh(shoeGeo, shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.position.set(0, -0.78, -0.04);
    pivot.add(thigh, calf, shoe);
    group.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  let walkPhase = 0;

  const updateAnimation = (
    dt: number,
    speed: number,
    seated: boolean,
    crouched: boolean,
    timeSec: number,
  ) => {
    if (seated) {
      torsoGroup.position.y = THREE.MathUtils.damp(torsoGroup.position.y, 0.56, 10, dt);
      leftLeg.position.y = THREE.MathUtils.damp(leftLeg.position.y, 0.54, 10, dt);
      rightLeg.position.y = THREE.MathUtils.damp(rightLeg.position.y, 0.54, 10, dt);
      leftLeg.rotation.x = THREE.MathUtils.damp(leftLeg.rotation.x, -1.35, 10, dt);
      rightLeg.rotation.x = THREE.MathUtils.damp(rightLeg.rotation.x, -1.35, 10, dt);
      leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, -0.45, 10, dt);
      rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.45, 10, dt);
      torsoGroup.rotation.x = THREE.MathUtils.damp(torsoGroup.rotation.x, 0.04, 10, dt);
      return;
    }

    const crouchOffset = crouched ? -0.26 : 0;
    torsoGroup.position.y = THREE.MathUtils.damp(torsoGroup.position.y, 0.88 + crouchOffset, 10, dt);
    leftLeg.position.y = THREE.MathUtils.damp(leftLeg.position.y, 0.84 + crouchOffset * 0.7, 10, dt);
    rightLeg.position.y = THREE.MathUtils.damp(rightLeg.position.y, 0.84 + crouchOffset * 0.7, 10, dt);

    if (speed > 0.15) {
      walkPhase += dt * (speed * 2.5);
      const swing = Math.min(0.62, speed * 0.15);
      leftLeg.rotation.x = Math.sin(walkPhase) * swing;
      rightLeg.rotation.x = -Math.sin(walkPhase) * swing;
      leftArm.rotation.x = -Math.sin(walkPhase) * swing * 0.72;
      rightArm.rotation.x = Math.sin(walkPhase) * swing * 0.72;
      torsoGroup.rotation.x = THREE.MathUtils.damp(torsoGroup.rotation.x, speed > 3 ? -0.07 : -0.03, 8, dt);
    } else {
      const idleBreath = Math.sin(timeSec * 1.6) * 0.02;
      leftLeg.rotation.x = THREE.MathUtils.damp(leftLeg.rotation.x, 0, 10, dt);
      rightLeg.rotation.x = THREE.MathUtils.damp(rightLeg.rotation.x, 0, 10, dt);
      leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, idleBreath, 10, dt);
      rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -idleBreath, 10, dt);
      torsoGroup.rotation.x = THREE.MathUtils.damp(torsoGroup.rotation.x, crouched ? -0.14 : 0, 10, dt);
    }
  };

  return {
    group,
    updateAnimation,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
