import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';

export interface GameState {
  health: number;
  stamina: number;
  isDead: boolean;
  score: number;
  message: string;
}

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private onStateUpdate: (state: GameState) => void;
  // Three.js
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls!: PointerLockControls;
  // Cannon-es
  private world: CANNON.World;

  // Game State
  private state: GameState = { health: 100, stamina: 100, isDead: false, score: 0, message: "Click to Start" };
  private lastTime: number = 0;
  private isRunning: boolean = true;
  private t: number = 0;

  // Movement & Input
  private keys: Record<string, boolean> = {};
  private velocity: THREE.Vector3 = new THREE.Vector3();
  private direction: THREE.Vector3 = new THREE.Vector3();
  // Player state
  private isSprinting = false;
  private isCrouching = false;
  private isSliding = false;
  private slideTimer = 0;
  private isGrounded = true;
  private fallVelocity = 0;
  
  // Combat & Interaction
  private punchTimer = 0;
  private kickTimer = 0;
  private throwTimer = 0;
  private heldCrate: CANNON.Body | null = null;
  private heldCrateMesh: THREE.Object3D | null = null;

  // Physics Bodies
  private playerBody!: CANNON.Body;
  private physicsObjects: { body: CANNON.Body; mesh: THREE.Object3D; isCrate?: boolean; type?: string }[] = [];
  private enemies: { group: THREE.Group; body: CANNON.Body; health: number; limbs: any, isDead: boolean, hitTimer: number, attackTimer: number }[] = [];

  // Visuals
  private playerGroup: THREE.Group;
  private playerLimbs: any = {};
  
  // Materials and Geometries
  private matDefault = new THREE.MeshLambertMaterial({ color: 0xcccccc });
  private matCrate = new THREE.MeshLambertMaterial({ color: 0x8b5a2b });
  private matEnemy = new THREE.MeshLambertMaterial({ color: 0xff3333 });
  private matPlayer = new THREE.MeshLambertMaterial({ color: 0x3333ff });

  private playerMaterial!: CANNON.Material;
  private physicsMaterial!: CANNON.Material;
  private enemyMaterial!: CANNON.Material;

  constructor(canvas: HTMLCanvasElement, onStateUpdate: (state: GameState) => void) {
    this.canvas = canvas;
    this.onStateUpdate = onStateUpdate;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87CEEB);
    this.scene.fog = new THREE.Fog(0x87CEEB, 10, 100);
    
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.world = new CANNON.World();
    this.world.gravity.set(0, -25, 0);
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    (this.world.solver as CANNON.GSSolver).iterations = 10;

    // Define physics materials
    this.physicsMaterial = new CANNON.Material('physics');
    this.playerMaterial = new CANNON.Material('player');
    this.enemyMaterial = new CANNON.Material('enemy');
    
    // Contact material: Player vs Everything Else (no friction so player doesn't get stuck)
    const playerPhysicsContact = new CANNON.ContactMaterial(this.playerMaterial, this.physicsMaterial, { 
        friction: 0.0, 
        restitution: 0.0 
    });
    this.world.addContactMaterial(playerPhysicsContact);
    
    // Contact material: Enemy vs Everything Else
    const enemyPhysicsContact = new CANNON.ContactMaterial(this.enemyMaterial, this.physicsMaterial, { 
        friction: 0.0, 
        restitution: 0.0 
    });
    this.world.addContactMaterial(enemyPhysicsContact);
    
    // default material logic
    this.world.defaultContactMaterial.friction = 0.5;
    this.world.defaultContactMaterial.restitution = 0.0;
    
    // Set material for all generic bodies to physicsMaterial unless overridden
    this.world.defaultMaterial = this.physicsMaterial;
    
    this.playerGroup = new THREE.Group();
    this.scene.add(this.playerGroup);

    this.initLights();
    this.initEnvironment();
    this.initPlayer();
    this.initControls();
    this.initEventListeners();
    
    // Spawn some enemies
    for (let i=0; i<5; i++) {
        this.spawnEnemy(new THREE.Vector3(Math.random() * 40 - 20, 5, Math.random() * -40 - 10));
    }

    requestAnimationFrame(this.animate.bind(this));
  }

  private updateState(updates: Partial<GameState>) {
    this.state = { ...this.state, ...updates };
    this.onStateUpdate(this.state);
  }

  private initLights() {
    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(20, 50, 20);
    dirLight.castShadow = true;
    dirLight.shadow.camera.top = 50;
    dirLight.shadow.camera.bottom = -50;
    dirLight.shadow.camera.left = -50;
    dirLight.shadow.camera.right = 50;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    this.scene.add(dirLight);
  }

  private initEnvironment() {
    // Floor
    const floorShape = new CANNON.Plane();
    const floorBody = new CANNON.Body({ mass: 0, shape: floorShape, material: this.physicsMaterial });
    floorBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(floorBody);
    
    // Grid texture
    const size = 150;
    const divisions = 150;
    const gridHelper = new THREE.GridHelper(size, divisions, 0x333333, 0x555555);
    gridHelper.position.y = 0.01;
    this.scene.add(gridHelper);

    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(250, 250),
      new THREE.MeshLambertMaterial({ color: 0x1f2326 })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    this.scene.add(floorMesh);

    this.buildCity();

    // Interactable Crates
    for(let i=0; i<15; i++) {
       const x = Math.random() * 40 - 20;
       const z = Math.random() * 40 - 20;
       if(Math.abs(x) < 5 && Math.abs(z) < 5) continue; // Keep spawn clear
       this.createBox(new THREE.Vector3(x, 5, z), new THREE.Vector3(1, 1, 1), 50, this.matCrate, true);
    }
  }

  private buildCity() {
      const houseMat = new THREE.MeshLambertMaterial({ color: 0xecf0f1 });
      const roofMat = new THREE.MeshLambertMaterial({ color: 0xc0392b });
      const storeMat = new THREE.MeshLambertMaterial({ color: 0x95a5a6 });
      const woodMat = new THREE.MeshLambertMaterial({ color: 0x795548 });
      const leafMat = new THREE.MeshLambertMaterial({ color: 0x27ae60 });
      const grassMat = new THREE.MeshLambertMaterial({ color: 0x2ecc71 });

      // Create groups of buildings along "streets"
      const streetSize = 20;
      
      for(let x = -60; x <= 60; x += streetSize) {
          for(let z = -60; z <= 60; z += streetSize) {
              if (Math.abs(x) < 15 && Math.abs(z) < 15) continue; // Leave center empty for player spawn
              
              const rand = Math.random();
              if (rand < 0.4) {
                 // House
                 this.createBox(new THREE.Vector3(x, 2.5, z), new THREE.Vector3(6, 5, 6), 0, houseMat);
                 // Roof (A simple physical box or prism visual. Let's just use a visual prism and a box collider)
                 const roofMesh = new THREE.Mesh(new THREE.ConeGeometry(5, 3, 4), roofMat);
                 roofMesh.position.set(x, 6.5, z);
                 roofMesh.rotation.y = Math.PI/4;
                 roofMesh.castShadow = true;
                 this.scene.add(roofMesh);
              } else if (rand < 0.7) {
                 // Store
                 this.createBox(new THREE.Vector3(x, 3, z), new THREE.Vector3(10, 6, 8), 0, storeMat);
                 // Store awning
                 const awning = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 3), roofMat);
                 awning.position.set(x, 3.5, z + 4.5);
                 awning.rotation.x = -0.2;
                 awning.castShadow = true;
                 this.scene.add(awning);
              } else {
                 // Park / Grass area
                 const grass = new THREE.Mesh(new THREE.BoxGeometry(12, 0.2, 12), grassMat);
                 grass.position.set(x, 0.1, z);
                 grass.receiveShadow = true;
                 this.scene.add(grass);
                 
                 // Trees (only visual for leaves, physics for trunk)
                 for(let t = 0; t < 3; t++) {
                     const tx = x + (Math.random() * 8 - 4);
                     const tz = z + (Math.random() * 8 - 4);
                     // Trunk
                     this.createBox(new THREE.Vector3(tx, 1, tz), new THREE.Vector3(0.5, 2, 0.5), 0, woodMat);
                     // Leaves
                     const leaves = new THREE.Mesh(new THREE.DodecahedronGeometry(2), leafMat);
                     leaves.position.set(tx, 3, tz);
                     leaves.castShadow = true;
                     this.scene.add(leaves);
                 }
              }
          }
      }
  }

  private createBox(pos: THREE.Vector3, size: THREE.Vector3, mass: number, material: THREE.Material, isCrate: boolean = false) {
    const shape = new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2));
    const body = new CANNON.Body({ mass, shape, material: this.physicsMaterial });
    body.position.copy(pos as any);
    this.world.addBody(body);

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.physicsObjects.push({ body, mesh, isCrate, type: isCrate ? 'crate' : 'env' });
    
    if (isCrate) {
        body.addEventListener("collide", (e: any) => {
            if(body.velocity.length() > 10) {
                 this.handleCrateImpact(body, e.body, body.velocity);
            }
        });
    }
    return body;
  }
  
  private createBodyMesh(material: THREE.Material, hideHead: boolean = false) {
    const group = new THREE.Group();
    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.0, 0.4), material);
    torso.position.y = 1.1;
    torso.castShadow = true; group.add(torso);
    // Head
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), material);
    head.position.y = 1.85;
    head.castShadow = true; 
    head.visible = !hideHead;
    group.add(head);
    
    // Arms (Shoulder -> Elbow)
    const armLGroup = new THREE.Group(); armLGroup.position.set(-0.55, 1.5, 0);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.4, 0.25), material);
    armL.position.y = -0.2; armL.castShadow = true; armLGroup.add(armL); group.add(armLGroup);
    
    // Forearms
    const forearmLGroup = new THREE.Group(); forearmLGroup.position.set(0, -0.4, 0);
    const forearmL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.2), material);
    forearmL.position.y = -0.2; forearmL.castShadow = true; forearmLGroup.add(forearmL); armLGroup.add(forearmLGroup);

    const armRGroup = new THREE.Group(); armRGroup.position.set(0.55, 1.5, 0);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.4, 0.25), material);
    armR.position.y = -0.2; armR.castShadow = true; armRGroup.add(armR); group.add(armRGroup);
    
    const forearmRGroup = new THREE.Group(); forearmRGroup.position.set(0, -0.4, 0);
    const forearmR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.2), material);
    forearmR.position.y = -0.2; forearmR.castShadow = true; forearmRGroup.add(forearmR); armRGroup.add(forearmRGroup);
    
    // Legs (Hip -> Knee)
    const legLGroup = new THREE.Group(); legLGroup.position.set(-0.25, 0.8, 0);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), material);
    legL.position.y = -0.225; legL.castShadow = true; legLGroup.add(legL); group.add(legLGroup);
    
    // Calves
    const calfLGroup = new THREE.Group(); calfLGroup.position.set(0, -0.45, 0);
    const calfL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.45, 0.25), material);
    calfL.position.y = -0.225; calfL.castShadow = true; calfLGroup.add(calfL); legLGroup.add(calfLGroup);
    
    const legRGroup = new THREE.Group(); legRGroup.position.set(0.25, 0.8, 0);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), material);
    legR.position.y = -0.225; legR.castShadow = true; legRGroup.add(legR); group.add(legRGroup);
    
    const calfRGroup = new THREE.Group(); calfRGroup.position.set(0, -0.45, 0);
    const calfR = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.45, 0.25), material);
    calfR.position.y = -0.225; calfR.castShadow = true; calfRGroup.add(calfR); legRGroup.add(calfRGroup);

    return { 
        group, head, torso, 
        armL: armLGroup, forearmL: forearmLGroup,
        armR: armRGroup, forearmR: forearmRGroup, 
        legL: legLGroup, calfL: calfLGroup, 
        legR: legRGroup, calfR: calfRGroup 
    };
  }

  private initPlayer() {
    // Player collider
    const shape = new CANNON.Box(new CANNON.Vec3(0.4, 1.05, 0.4));
    this.playerBody = new CANNON.Body({
      mass: 80,
      shape: shape,
      fixedRotation: true,
      material: this.playerMaterial
    });
    
    this.playerBody.position.set(0, 5, 0);
    this.playerBody.linearDamping = 0.01; // Low damping because we manually handle movement/friction
    this.world.addBody(this.playerBody);

    const limbs = this.createBodyMesh(this.matPlayer, false);
    
    this.playerGroup.add(limbs.group);
    this.playerLimbs = limbs;
    
    // Attach Camera
    this.scene.add(this.camera);
    // Camera is naturally at origin, we will sync it in update loop to head position
  }

  private spawnEnemy(pos: THREE.Vector3) {
      const shape = new CANNON.Box(new CANNON.Vec3(0.4, 1.05, 0.4));
      const enemyBody = new CANNON.Body({ mass: 80, shape, fixedRotation: true, material: this.enemyMaterial });
      enemyBody.position.copy(pos as any);
      enemyBody.linearDamping = 0.01;
      this.world.addBody(enemyBody);

      const limbs = this.createBodyMesh(this.matEnemy, false);
      this.scene.add(limbs.group);

      this.enemies.push({ body: enemyBody, group: limbs.group, limbs, health: 100, isDead: false, hitTimer: 0, attackTimer: 0 });
  }

  private handleCrateImpact(crateBody: CANNON.Body, otherBody: CANNON.Body, vel: CANNON.Vec3) {
      const impactForce = vel.length();
      if(impactForce < 15) return;
      
      const enemy = this.enemies.find(e => e.body === otherBody);
      if(enemy && !enemy.isDead) {
          enemy.health -= impactForce * 2;
          enemy.hitTimer = 0.5; // Flash red
          if(enemy.health <= 0) {
              this.killEnemy(enemy, vel);
          }
      }
  }

  private killEnemy(enemy: any, impactVel: CANNON.Vec3 | THREE.Vector3) {
      enemy.isDead = true;
      this.scene.remove(enemy.group);
      this.world.removeBody(enemy.body);
      this.updateState({ score: this.state.score + 100 });
      
      const vel = new CANNON.Vec3(impactVel.x, impactVel.y + 10, impactVel.z); // add upward push
      this.spawnRagdoll(enemy.group.position, enemy.group.quaternion, this.matEnemy, vel);
  }

  private initControls() {
    this.controls = new PointerLockControls(this.camera, document.body);

    this.renderer.domElement.addEventListener('click', () => {
      if(!this.state.isDead) this.controls.lock();
    });
    
    this.controls.addEventListener('lock', () => this.updateState({ message: '' }));
    this.controls.addEventListener('unlock', () => {
        if(!this.state.isDead) this.updateState({ message: 'Click to Resume' });
    });
  }

  public mobileJoysticks = {
      move: { x: 0, y: 0 },
  };

  public applyLookDelta(dx: number, dy: number) {
      if (!this.camera || this.state.isDead) return;
      const eulerLook = new THREE.Euler(0, 0, 0, 'YXZ');
      eulerLook.setFromQuaternion(this.camera.quaternion);
      eulerLook.y -= dx * 0.005; 
      eulerLook.x -= dy * 0.005;
      eulerLook.x = Math.max(-Math.PI/2, Math.min(Math.PI/2, eulerLook.x));
      this.camera.quaternion.setFromEuler(eulerLook);
  }

  public triggerAction(action: string) {
      switch(action) {
         case 'punch': if(this.heldCrate) this.throwCrate(); else this.triggerPunch(); break;
         case 'kick': this.triggerKick(); break;
         case 'grab': this.attemptGrab(); break;
         case 'jump': 
            if(this.isGrounded && !this.isCrouching && !this.isSliding) {
                this.playerBody.velocity.y = 10;
                this.isGrounded = false;
            }
            break;
         case 'crouch': this.toggleCrouch(!this.isCrouching); break;
         case 'sprint_on': this.keys['ShiftLeft'] = true; break;
         case 'sprint_off': this.keys['ShiftLeft'] = false; break;
      }
  }

  private handleResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    this.keys[e.code] = true;
    if(e.code === 'KeyC' || e.code === 'ControlLeft') {
        if(!this.isCrouching) this.toggleCrouch(true);
    }
    if(e.code === 'KeyE') this.attemptGrab();
    if(e.code === 'KeyF') this.triggerKick();
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys[e.code] = false;
    if(e.code === 'KeyC' || e.code === 'ControlLeft') {
        this.toggleCrouch(false);
    }
  };

  private handleMouseDown = (e: MouseEvent) => {
      if(!this.controls.isLocked || this.state.isDead) return;
      if(e.button === 0) { // Left click
          if(this.heldCrate) {
              this.throwCrate();
          } else {
              this.triggerPunch();
          }
      }
  };

  private initEventListeners() {
    document.addEventListener('keydown', this.handleKeyDown);
    document.addEventListener('keyup', this.handleKeyUp);
    document.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('resize', this.handleResize);
  }

  public destroy() {
      this.isRunning = false;
      document.removeEventListener('keydown', this.handleKeyDown);
      document.removeEventListener('keyup', this.handleKeyUp);
      document.removeEventListener('mousedown', this.handleMouseDown);
      window.removeEventListener('resize', this.handleResize);
      if (this.controls) this.controls.dispose();
      this.renderer.dispose();
  }

  private toggleCrouch(crouch: boolean) {
      if(crouch === this.isCrouching) return;
      this.isCrouching = crouch;
      
      // If pressing crouch while sprinting -> Slide
      if(crouch && this.keys['ShiftLeft'] && this.isGrounded && this.playerBody.velocity.length() > 5) {
          this.isSliding = true;
          this.slideTimer = 1.0;
          const forward = this.getForwardVector();
          // Boost forward
          this.playerBody.velocity.x += forward.x * 20;
          this.playerBody.velocity.z += forward.z * 20;
      } else if (!crouch) {
          this.isSliding = false;
      }
  }

  private getActionOrigin(): THREE.Vector3 {
      const pos = this.playerGroup.position.clone();
      pos.y += 1.5;
      return pos;
  }

  private triggerPunch() {
      if(this.punchTimer > 0 || this.kickTimer > 0) return; // Cooldown
      this.punchTimer = 0.5;
      
      // Raycast damage
      const dist = 3;
      const origin = this.getActionOrigin();
      
      this.enemies.forEach(enemy => {
         if(!enemy.isDead && enemy.group.position.distanceTo(origin) < dist) {
            // Direction check
            const dirToEnemy = enemy.group.position.clone().sub(origin).normalize();
            if(dirToEnemy.dot(this.getForwardVector()) > 0.6) {
                 enemy.health -= 35;
                 enemy.hitTimer = 0.5;
                 const impact = this.getForwardVector().multiplyScalar(40);
                 enemy.body.velocity.x += impact.x * 0.5;
                 enemy.body.velocity.z += impact.z * 0.5;
                 if(enemy.health <= 0) this.killEnemy(enemy, impact);
            }
         }
      });
  }

  private triggerKick() {
      if(this.kickTimer > 0 || this.punchTimer > 0) return;
      this.kickTimer = 0.8;
      
      // Kick slows player down slightly
      const forward = this.getForwardVector();
      this.playerBody.velocity.x -= forward.x * 5;
      this.playerBody.velocity.z -= forward.z * 5;

      // Damage
      const origin = this.getActionOrigin();
      this.enemies.forEach(enemy => {
         if(!enemy.isDead && enemy.group.position.distanceTo(origin) < 3.5) {
            const dirToEnemy = enemy.group.position.clone().sub(origin).normalize();
            if(dirToEnemy.dot(this.getForwardVector()) > 0.6) {
                 enemy.health -= 50;
                 enemy.hitTimer = 0.5;
                 const impact = this.getForwardVector().multiplyScalar(60);
                 enemy.body.velocity.x += impact.x;
                 enemy.body.velocity.z += impact.z;
                 if(enemy.health <= 0) this.killEnemy(enemy, impact);
            }
         }
      });
  }

  private attemptGrab() {
      if(this.heldCrate) {
          // Drop it
          this.dropCrate();
          return;
      }
      // Raycast to find crate
      const origin = this.getActionOrigin();
      let minDistance = 4;
      const raycaster = new THREE.Raycaster(origin, this.getForwardVector());
      const intersects = raycaster.intersectObjects(this.physicsObjects.map(p => p.mesh));
      
      if(intersects.length > 0 && intersects[0].distance < minDistance) {
          const hitObj = this.physicsObjects.find(p => p.mesh === intersects[0].object);
          if(hitObj && hitObj.isCrate) {
             this.heldCrate = hitObj.body;
             this.heldCrateMesh = hitObj.mesh;
             // Remove from physics simulation while holding
             this.world.removeBody(this.heldCrate);
             this.heldCrateMesh.castShadow = false;
          }
      }
  }

  private throwCrate() {
      if(!this.heldCrate || !this.heldCrateMesh) return;
      this.throwTimer = 0.5;
      
      const chestPos = this.playerGroup.position.clone();
      chestPos.y += 1.2;
      const fwd = this.getForwardVector();
      const pos = chestPos.add(fwd.clone().multiplyScalar(1.5));
      
      this.heldCrate.position.copy(pos as any);
      
      // Apply momentum + throw force
      const throwForce = 40;
      this.heldCrate.velocity.set(
          this.playerBody.velocity.x + fwd.x * throwForce,
          this.playerBody.velocity.y + fwd.y * throwForce + 5, // slightly upward
          this.playerBody.velocity.z + fwd.z * throwForce
      );
      this.heldCrate.angularVelocity.set(Math.random() * 5, Math.random() * 5, Math.random() * 5);
      
      this.world.addBody(this.heldCrate);
      this.heldCrateMesh.castShadow = true;
      this.heldCrate = null;
      this.heldCrateMesh = null;
  }

  private dropCrate() {
      if(!this.heldCrate || !this.heldCrateMesh) return;
      const chestPos = this.playerGroup.position.clone();
      chestPos.y += 1.2;
      const fwd = this.getForwardVector();
      const pos = chestPos.add(fwd.clone().multiplyScalar(0.8));
      
      this.heldCrate.position.copy(pos as any);
      this.heldCrate.velocity.set(this.playerBody.velocity.x, this.playerBody.velocity.y, this.playerBody.velocity.z);
      this.world.addBody(this.heldCrate);
      this.heldCrateMesh.castShadow = true;
      this.heldCrate = null;
      this.heldCrateMesh = null;
  }

  private getForwardVector() {
      const vec = new THREE.Vector3();
      this.camera.getWorldDirection(vec);
      return vec.normalize();
  }
  
  private measureGroundedState() {
     // Check floor collision
     let grounded = false;
     
     // Evaluate contacts
     for (let i = 0; i < this.world.contacts.length; i++) {
        const c = this.world.contacts[i];
        if (c.bi === this.playerBody || c.bj === this.playerBody) {
            let n = new CANNON.Vec3();
            if(c.bi === this.playerBody) { c.ni.negate(n); } else { n.copy(c.ni); }
            if (n.y > 0.5) grounded = true; // Floor normal points UP
        }
     }
     
     // Fall damage logic
     if(!this.isGrounded && grounded) {
         if(this.fallVelocity < -20) {
             const damage = Math.min(100, Math.floor(Math.abs(this.fallVelocity) - 20) * 3);
             this.updateState({ health: Math.max(0, this.state.health - damage) });
             if(this.state.health <= 0) this.killPlayer();
         }
     }
     if(!grounded) {
         this.fallVelocity = this.playerBody.velocity.y;
     }

     this.isGrounded = grounded;
  }

  private killPlayer() {
      if(this.state.isDead) return;
      this.updateState({ isDead: true, message: "YOU DIED" });
      this.controls.unlock();
      
      // Spawn player ragdoll!
      this.world.removeBody(this.playerBody);
      const camParams = this.spawnRagdoll(this.playerGroup.position, this.playerGroup.quaternion, this.matPlayer, this.playerBody.velocity);
      
      // Attach camera to ragdoll head
      this.playerGroup.visible = false;
      this.scene.add(this.camera);
      // We will sync camera to camParams.headBody in the update loop!
      (this.camera as any).ragdollTarget = camParams.headBody;
  }

  private spawnRagdoll(pos: THREE.Vector3, rot: THREE.Quaternion, material: THREE.Material, velocity: CANNON.Vec3 | THREE.Vector3) {
      const createPart = (w:number,h:number,d:number, offsetOriginal: THREE.Vector3) => {
          const mass = w*h*d*50;
          const shape = new CANNON.Box(new CANNON.Vec3(w/2, h/2, d/2));
          const body = new CANNON.Body({ mass, shape, linearDamping: 0.9, angularDamping: 0.9, material: this.physicsMaterial });
          
          // Disable collision between ragdoll parts
          body.collisionFilterGroup = 2; // custom group for ragdoll
          body.collisionFilterMask = 1;  // only collide with environment (group 1)
          
          const offset = offsetOriginal.clone();
          const worldPos = pos.clone().add(offset.applyQuaternion(rot));
          body.position.copy(worldPos as any);
          body.quaternion.copy(rot as any);
          
          // Dampen inherited velocity so they don't launch into orbit
          const v = new THREE.Vector3(velocity.x, velocity.y, velocity.z).multiplyScalar(0.3);
          body.velocity.copy(v as any);
          
          this.world.addBody(body);
          
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), material);
          mesh.castShadow = true;
          this.scene.add(mesh);
          return {body, mesh};
      };

      const torso = createPart(0.8, 1.0, 0.4, new THREE.Vector3(0, 1.1, 0));
      const head = createPart(0.5, 0.5, 0.5, new THREE.Vector3(0, 1.85, 0));
      const armL = createPart(0.25, 0.8, 0.25, new THREE.Vector3(-0.55, 1.1, 0));
      const armR = createPart(0.25, 0.8, 0.25, new THREE.Vector3(0.55, 1.1, 0));
      const legL = createPart(0.3, 0.8, 0.3, new THREE.Vector3(-0.25, 0.4, 0));
      const legR = createPart(0.3, 0.8, 0.3, new THREE.Vector3(0.25, 0.4, 0));

      // Constraints
      const p2p = (b1:any, b2:any, p1: CANNON.Vec3, p2: CANNON.Vec3) => {
          const c = new CANNON.PointToPointConstraint(b1, p1, b2, p2);
          this.world.addConstraint(c);
      };
      
      // These pivots are local coordinates to the bodies
      p2p(torso.body, head.body, new CANNON.Vec3(0, 0.5, 0), new CANNON.Vec3(0, -0.25, 0));
      p2p(torso.body, armL.body, new CANNON.Vec3(-0.55, 0.4, 0), new CANNON.Vec3(0, 0.4, 0));
      p2p(torso.body, armR.body, new CANNON.Vec3(0.55, 0.4, 0), new CANNON.Vec3(0, 0.4, 0));
      p2p(torso.body, legL.body, new CANNON.Vec3(-0.25, -0.3, 0), new CANNON.Vec3(0, 0.4, 0));
      p2p(torso.body, legR.body, new CANNON.Vec3(0.25, -0.3, 0), new CANNON.Vec3(0, 0.4, 0));

      this.physicsObjects.push(
          {body: torso.body, mesh: torso.mesh},
          {body: head.body, mesh: head.mesh},
          {body: armL.body, mesh: armL.mesh},
          {body: armR.body, mesh: armR.mesh},
          {body: legL.body, mesh: legL.mesh},
          {body: legR.body, mesh: legR.mesh}
      );

      return { headBody: head.body };
  }

  private updateMovement(dt: number) {
     if(this.state.isDead) return;

     this.measureGroundedState();

     let speedMultiplier = 1.0;
     
     if (this.keys['ShiftLeft'] && this.state.stamina > 0 && !this.isCrouching && !this.isSliding) {
        speedMultiplier = 2.0; // Sprint
        this.isSprinting = true;
        this.updateState({ stamina: Math.max(0, this.state.stamina - dt * 20) });
     } else {
        this.isSprinting = false;
        this.updateState({ stamina: Math.min(100, this.state.stamina + dt * 15) });
     }

     if(this.isCrouching) speedMultiplier = 0.5;

     let targetSpeed = 12 * speedMultiplier;
     if(this.isSliding) {
         this.slideTimer -= dt;
         if(this.slideTimer <= 0) {
             this.isSliding = false; // End slide automatically
             if(!this.keys['KeyC'] && !this.keys['ControlLeft']) this.toggleCrouch(false);
         }
         targetSpeed = 0; // Friction takes over during slide, no manual input processed
     }

     if (this.keys['Space'] && this.isGrounded && !this.isCrouching && !this.isSliding) {
        this.playerBody.velocity.y = 10;
        this.isGrounded = false;
     }

     if(!this.isSliding) {
         // Custom FPS Controller Logic
         const euler = new THREE.Euler(0,0,0, 'YXZ');
         euler.setFromQuaternion(this.camera.quaternion);
         
         const direction = new THREE.Vector3();
         if(this.keys['KeyW']) direction.z -= 1;
         if(this.keys['KeyS']) direction.z += 1;
         if(this.keys['KeyA']) direction.x -= 1;
         if(this.keys['KeyD']) direction.x += 1;
         
         if (this.mobileJoysticks.move.x !== 0 || this.mobileJoysticks.move.y !== 0) {
             direction.x += this.mobileJoysticks.move.x;
             direction.z += this.mobileJoysticks.move.y;
         }
         
         if (direction.lengthSq() > 0) direction.normalize();
         direction.applyAxisAngle(new THREE.Vector3(0,1,0), euler.y);

         // Apply movement velocities directly for snappier controls
         if(this.isGrounded) {
             if(direction.lengthSq() > 0) {
                 const accel = Math.min(1, 25 * dt);
                 this.playerBody.velocity.x = THREE.MathUtils.lerp(this.playerBody.velocity.x, direction.x * targetSpeed, accel);
                 this.playerBody.velocity.z = THREE.MathUtils.lerp(this.playerBody.velocity.z, direction.z * targetSpeed, accel);
             } else {
                 // Ground Friction when no buttons pressed
                 this.playerBody.velocity.x *= 0.7;
                 this.playerBody.velocity.z *= 0.7;
             }
         } else {
             // Air control (reduced acceleration)
             if(direction.lengthSq() > 0) {
                 const airAccel = Math.min(1, 2 * dt);
                 this.playerBody.velocity.x = THREE.MathUtils.lerp(this.playerBody.velocity.x, direction.x * targetSpeed, airAccel);
                 this.playerBody.velocity.z = THREE.MathUtils.lerp(this.playerBody.velocity.z, direction.z * targetSpeed, airAccel);
             }
         }
     } else {
         // Sliding friction
         this.playerBody.velocity.x *= 0.98;
         this.playerBody.velocity.z *= 0.98;
     }
  }

  private updateAnimations(dt: number) {
      if(this.state.isDead) return;
      
      const v = this.playerBody.velocity;
      // We only care about horizontal speed for walk cycle
      const speed = Math.sqrt(v.x*v.x + v.z*v.z);
      
      this.t += dt * speed * 0.4; // Animation time scale
      
      const limbs = this.playerLimbs;
      
      // Reset Default Rotations & Positions
      limbs.armL.rotation.set(0,0,0);
      limbs.armR.rotation.set(0,0,0);
      limbs.forearmL.rotation.set(0,0,0);
      limbs.forearmR.rotation.set(0,0,0);
      limbs.legL.rotation.set(0,0,0);
      limbs.legR.rotation.set(0,0,0);
      limbs.calfL.rotation.set(0,0,0);
      limbs.calfR.rotation.set(0,0,0);
      
      limbs.armL.position.set(-0.55, 1.5, 0);
      limbs.armR.position.set(0.55, 1.5, 0);
      limbs.legL.position.set(-0.25, 0.8, 0);
      limbs.legR.position.set(0.25, 0.8, 0);
      
      limbs.torso.rotation.set(0,0,0);
      limbs.torso.position.y = 1.1;
      limbs.head.position.y = 1.85;
      limbs.head.rotation.set(0,0,0);

      // Walk / Run Cycle (Procedural Animation)
      if(speed > 1.0 && this.isGrounded) {
         // The main swing parameter for arms and legs
         const stride = Math.sin(this.t);
         const strideCos = Math.cos(this.t);
         const bounce = Math.abs(Math.sin(this.t * 2));
         
         const intensity = Math.min(speed / 10, 1.0); // Scale up to max sprint speed

         // Arms (swing forward and back)
         limbs.armL.rotation.x = stride * 0.8 * intensity;
         limbs.armL.rotation.z = Math.abs(stride) * 0.1 * intensity;
         limbs.forearmL.rotation.x = (stride < 0 ? -stride * 0.5 : 0) * intensity; // Bend elbow when arm is forward

         limbs.armR.rotation.x = -stride * 0.8 * intensity;
         limbs.armR.rotation.z = -Math.abs(stride) * 0.1 * intensity;
         limbs.forearmR.rotation.x = (stride > 0 ? stride * 0.5 : 0) * intensity; // Bend elbow
         
         // Legs (Lift leg nicely when stepping forward with knees)
         // Negative rotation is forward. So when stride > 0, left leg goes backward (positive rot), right leg goes forward (negative rot).
         limbs.legL.rotation.x = -stride * 0.8 * intensity;
         limbs.calfL.rotation.x = (stride < 0 ? -stride * 1.2 : 0) * intensity; // Bend knee (rotate back/down)
         limbs.legL.position.y = 0.8 + (stride < 0 ? Math.sin(-stride * Math.PI) * 0.3 * intensity : 0);
         limbs.legL.position.z = (stride < 0 ? -Math.sin(-stride * Math.PI) * 0.2 * intensity : 0);
         
         limbs.legR.rotation.x = stride * 0.8 * intensity;
         limbs.calfR.rotation.x = (stride > 0 ? stride * 1.2 : 0) * intensity;
         limbs.legR.position.y = 0.8 + (stride > 0 ? Math.sin(stride * Math.PI) * 0.3 * intensity : 0);
         limbs.legR.position.z = (stride > 0 ? -Math.sin(stride * Math.PI) * 0.2 * intensity : 0);

         // Torso and Head Bob/Sway
         limbs.torso.position.y = 1.1 + bounce * 0.1 * intensity;
         limbs.torso.rotation.y = -stride * 0.1 * intensity; // Twist with the arms
         limbs.torso.rotation.z = strideCos * 0.05 * intensity; // Sway side to side
         
         limbs.head.position.y = 1.85 + bounce * 0.1 * intensity;
         limbs.head.rotation.y = -stride * 0.05 * intensity; // Compensate for torso twist somewhat
      } else if (this.isGrounded) {
         // Breath idle animation
         const breath = Math.sin(performance.now() * 0.002);
         limbs.torso.position.y = 1.1 + breath * 0.02;
         limbs.head.position.y = 1.85 + breath * 0.02;
         limbs.armL.rotation.z = breath * 0.03;
         limbs.armR.rotation.z = -breath * 0.03;
      }

      // Held Crate Override
      if (this.heldCrateMesh) {
         limbs.armL.rotation.x = Math.PI / 2 - 0.2;
         limbs.armL.rotation.z = Math.PI / 8;
         limbs.armR.rotation.x = Math.PI / 2 - 0.2;
         limbs.armR.rotation.z = -Math.PI / 8;
      }
      
      // Overrides
      if (this.isCrouching || this.isSliding) {
           limbs.group.position.y = -0.5; // Lower body purely visually, camera handles own offset
           limbs.legL.rotation.x = Math.PI / 2; // Legs forward/crouched
           limbs.legR.rotation.x = Math.PI / 2;
           limbs.legL.position.z = -0.5; 
           limbs.legR.position.z = -0.5;
           limbs.torso.rotation.x = Math.PI / 8; // Lean forward
           limbs.head.rotation.x = -Math.PI / 8; // Look up
      } else {
           limbs.group.position.y = 0;
      }

      // Held Crate / Throw
      if(this.throwTimer > 0) {
          limbs.armL.rotation.x = Math.PI / 2; // Arms jab forward
          limbs.armR.rotation.x = Math.PI / 2;
          this.throwTimer -= dt;
      } else if(this.heldCrateMesh) {
          // Hold stance (both arms up)
          limbs.armL.rotation.x = Math.PI / 2.5;
          limbs.armR.rotation.x = Math.PI / 2.5;
      }
      
      // Punch
      if(this.punchTimer > 0) {
          // Fast jab
          const prog = this.punchTimer / 0.5; // 1 to 0
          limbs.armR.rotation.x = (Math.PI/1.8) * Math.sin(prog * Math.PI);
          limbs.forearmR.rotation.x = (Math.PI/4) * Math.sin(prog * Math.PI);
          limbs.armR.rotation.z = -0.1;
          limbs.torso.rotation.y = Math.sin(prog * Math.PI) * 0.3; // Twist body into punch
          this.punchTimer -= dt;
      }

      // Kick
      if(this.kickTimer > 0) {
          const prog = this.kickTimer / 0.8;
          limbs.legR.rotation.x = (Math.PI/1.5) * Math.sin(prog * Math.PI);
          // Knee snaps: bends going up, straightens at peak, bends coming down
          limbs.calfR.rotation.x = Math.max(0, Math.sin(prog * Math.PI * 2) * 1.5);
          // Lean back
          limbs.torso.rotation.x = -Math.sin(prog * Math.PI) * 0.2;
          this.kickTimer -= dt;
      }
  }

  private updateEnemies(dt: number) {
     const playerPos = this.playerGroup.position;
     
     this.enemies.forEach(enemy => {
         if(enemy.isDead) return;

         // Hit flash
         if(enemy.hitTimer > 0) {
             enemy.hitTimer -= dt;
             enemy.limbs.group.children.forEach((c:any) => { if(c.material) c.material.color.setHex(0xffffff) });
         } else {
             enemy.limbs.group.children.forEach((c:any) => { if(c.material) c.material.color.setHex(0xff3333) });
         }

         // Sync physics to visual
         enemy.group.position.copy(enemy.body.position as any);
         enemy.group.position.y -= 1.05; // Body is 2.1 units tall, origin is center
         
         // Simple AI: Move towards player
         const dist = playerPos.distanceTo(enemy.group.position);
         if(dist <= 20) {
             const dir = playerPos.clone().sub(enemy.group.position);
             dir.y = 0; dir.normalize();
             
             if(dist > 1.5) {
                 // Move towards player
                 const accel = Math.min(1, 10 * dt);
                 enemy.body.velocity.x = THREE.MathUtils.lerp(enemy.body.velocity.x, dir.x * 5, accel);
                 enemy.body.velocity.z = THREE.MathUtils.lerp(enemy.body.velocity.z, dir.z * 5, accel);
                 
                 // Rotate visual to face player
                 enemy.group.lookAt(enemy.group.position.clone().add(dir));
                 // The mesh faces +Z, so lookAt makes it face away. Rotate by 180 degrees.
                 enemy.group.rotateY(Math.PI);
             } else {
                 // Stop moving
                 enemy.body.velocity.x *= 0.5;
                 enemy.body.velocity.z *= 0.5;
                 
                 // Attack player
                 if(enemy.attackTimer <= 0 && !this.state.isDead) {
                     this.updateState({ health: Math.max(0, this.state.health - 15) });
                     enemy.attackTimer = 1.0; // 1 second cooldown
                     if(this.state.health <= 0) this.killPlayer();
                 }
             }
         }
         
         if (enemy.attackTimer > 0) enemy.attackTimer -= dt;
         
         // Reset Default Rotations & Positions for enemies
         enemy.limbs.armL.rotation.set(0,0,0);
         enemy.limbs.armR.rotation.set(0,0,0);
         enemy.limbs.forearmL.rotation.set(0,0,0);
         enemy.limbs.forearmR.rotation.set(0,0,0);
         enemy.limbs.legL.rotation.set(0,0,0);
         enemy.limbs.legR.rotation.set(0,0,0);
         enemy.limbs.calfL.rotation.set(0,0,0);
         enemy.limbs.calfR.rotation.set(0,0,0);
         enemy.limbs.armL.position.set(-0.55, 1.5, 0);
         enemy.limbs.armR.position.set(0.55, 1.5, 0);
         enemy.limbs.legL.position.set(-0.25, 0.8, 0);
         enemy.limbs.legR.position.set(0.25, 0.8, 0);
         enemy.limbs.torso.rotation.set(0,0,0);
         enemy.limbs.torso.position.y = 1.1;
         enemy.limbs.head.position.y = 1.85;
         enemy.limbs.head.rotation.set(0,0,0);
         
         const v = enemy.body.velocity;
         const speed = Math.sqrt(v.x*v.x + v.z*v.z);
         if(speed > 1) {
             const t = this.lastTime * 0.01 * speed * 0.4;
             const stride = Math.sin(t);
             const strideCos = Math.cos(t);
             const bounce = Math.abs(Math.sin(t * 2));
             
             const intensity = Math.min(speed / 10, 1.0);

             // Arms
             enemy.limbs.armL.rotation.x = stride * 0.8 * intensity;
             enemy.limbs.armL.rotation.z = Math.abs(stride) * 0.1 * intensity;
             enemy.limbs.forearmL.rotation.x = (stride < 0 ? -stride * 0.5 : 0) * intensity;

             enemy.limbs.armR.rotation.x = -stride * 0.8 * intensity;
             enemy.limbs.armR.rotation.z = -Math.abs(stride) * 0.1 * intensity;
             enemy.limbs.forearmR.rotation.x = (stride > 0 ? stride * 0.5 : 0) * intensity;
             
             // Legs
             enemy.limbs.legL.rotation.x = -stride * 0.8 * intensity;
             enemy.limbs.calfL.rotation.x = (stride < 0 ? -stride * 1.2 : 0) * intensity;
             enemy.limbs.legL.position.y = 0.8 + (stride < 0 ? Math.sin(-stride * Math.PI) * 0.3 * intensity : 0);
             enemy.limbs.legL.position.z = (stride < 0 ? -Math.sin(-stride * Math.PI) * 0.2 * intensity : 0);
             
             enemy.limbs.legR.rotation.x = stride * 0.8 * intensity;
             enemy.limbs.calfR.rotation.x = (stride > 0 ? stride * 1.2 : 0) * intensity;
             enemy.limbs.legR.position.y = 0.8 + (stride > 0 ? Math.sin(stride * Math.PI) * 0.3 * intensity : 0);
             enemy.limbs.legR.position.z = (stride > 0 ? -Math.sin(stride * Math.PI) * 0.2 * intensity : 0);

             // Torso and Head Bob/Sway
             enemy.limbs.torso.position.y = 1.1 + bounce * 0.1 * intensity;
             enemy.limbs.torso.rotation.y = -stride * 0.1 * intensity;
             enemy.limbs.torso.rotation.z = strideCos * 0.05 * intensity;
             
             enemy.limbs.head.position.y = 1.85 + bounce * 0.1 * intensity;
             enemy.limbs.head.rotation.y = -stride * 0.05 * intensity;
         } else {
             // Breath idle animation
             const breath = Math.sin(performance.now() * 0.002 + enemy.body.id); // Add offset so they don't sync breathe perfectly
             enemy.limbs.torso.position.y = 1.1 + breath * 0.02;
             enemy.limbs.head.position.y = 1.85 + breath * 0.02;
             enemy.limbs.armL.rotation.z = breath * 0.03;
             enemy.limbs.armR.rotation.z = -breath * 0.03;
         }
         
         // Enemy attack anim
         if (enemy.attackTimer > 0.8) {
             // Fast double hand smash down
             const prog = (enemy.attackTimer - 0.8) / 0.2; // 1 to 0
             enemy.limbs.armL.rotation.x = Math.PI * Math.sin(prog * Math.PI);
             enemy.limbs.forearmL.rotation.x = Math.PI/2 * Math.sin(prog * Math.PI);
             enemy.limbs.armR.rotation.x = Math.PI * Math.sin(prog * Math.PI);
             enemy.limbs.forearmR.rotation.x = Math.PI/2 * Math.sin(prog * Math.PI);
             enemy.limbs.torso.rotation.x = Math.sin(prog * Math.PI) * 0.3;
         }
     });
  }

  private updateHeldCrate() {
      if(!this.heldCrateMesh) return;
      
      // Look direction from player
      const fwd = this.getForwardVector();
      
      // Position crate in hands (relative to player chest)
      const chestPos = this.playerGroup.position.clone();
      chestPos.y += 1.1; // roughly chest/hand level
      
      // Push slightly forward based on direction player is looking
      const heldPos = chestPos.add(fwd.clone().normalize().multiplyScalar(0.7));
      
      this.heldCrateMesh.position.copy(heldPos);
      
      // Face camera look direction with slight sway
      const t = performance.now()*0.005;
      const sway = new THREE.Euler(Math.sin(t)*0.05, Math.cos(t*1.1)*0.05, 0);
      
      const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.heldCrateMesh.quaternion.setFromEuler(new THREE.Euler(euler.x + sway.x, euler.y + sway.y, sway.z, 'YXZ'));
  }

  private animate(time: number) {
    if (!this.isRunning) return;
    requestAnimationFrame(this.animate.bind(this));

    const dt = Math.min((time - this.lastTime) / 1000, 0.1); // Cap dt
    this.lastTime = time;

    this.world.step(1 / 60, dt, 3);
    
    // Sync generic dynamic objects (like ragdolls, crates)
    this.physicsObjects.forEach(obj => {
       if(!this.heldCrate || this.heldCrate !== obj.body) { // Don't sync held crate if it's grabbed
          obj.mesh.position.copy(obj.body.position as any);
          obj.mesh.quaternion.copy(obj.body.quaternion as any);
       }
    });

    this.updateMovement(dt);
    this.updateAnimations(dt);
    this.updateEnemies(dt);
    this.updateHeldCrate();

    if(!this.state.isDead) {
        // Sync Player Group to Physics Body
        this.playerGroup.position.copy(this.playerBody.position as any);
        this.playerGroup.position.y -= 1.05; // Body is 2.1 units tall, origin is center
        
        // Sync camera to Head
        const eulerY = new THREE.Euler(0,0,0,'YXZ');
        eulerY.setFromQuaternion(this.camera.quaternion);
        this.playerGroup.setRotationFromEuler(new THREE.Euler(0, eulerY.y, 0)); // Turn whole body with camera horizontal look

        const expectedCamY = this.isCrouching || this.isSliding ? 0.8 : 1.7;
        
        // Third person camera offset (behind and slightly up)
        const camOffset = new THREE.Vector3(0, 0, 4.0); // 4 units behind
        
        // Apply camera rotation to the offset
        camOffset.applyQuaternion(this.camera.quaternion);

        this.camera.position.set(
            this.playerBody.position.x + camOffset.x,
            this.playerBody.position.y - 1.05 + expectedCamY + camOffset.y,
            this.playerBody.position.z + camOffset.z
        );
    } else {
        // Ragdoll camera!
        const camRagdoll = (this.camera as any).ragdollTarget as CANNON.Body;
        if(camRagdoll) {
            this.camera.position.copy(camRagdoll.position as any);
            // Optional: let camera rotation match ragdoll? Very nauseating! But realistic.
            // this.camera.quaternion.copy(camRagdoll.quaternion as any);
        }
    }

    this.renderer.render(this.scene, this.camera);
  }
}
