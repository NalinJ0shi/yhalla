import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
// ⭐ NEW: Import the GLTFLoader ⭐
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; 

// --- Configuration Constants ---
// ⭐ NEW: Define the Y-axis floor constraint ⭐
const MIN_CAMERA_Y_CONSTRAINT = 5.0;
const MIN_CAMERA_Y = 1.8;     
const DEFAULT_VIEW_SIZE = 4;
const MIN_VIEW_SIZE = 4;    
const MAX_VIEW_SIZE = 10;   
const PAN_SPEED_FACTOR = 0.1; 

// --- Fireflies configuration ---
const FIREFLY_COUNT = 150; // number of fireflies (tune for performance)
const FIREFLY_AREA_RADIUS = 10; // radius around model center
const FIREFLY_MIN_Y = 0.5;
const FIREFLY_MAX_Y = 6.0;
const FIREFLY_SPEED = 0.01; // per-frame movement scale
const FIREFLY_SIZE = 0.08; // point size (orthographic scale may vary)

// ⭐ NEW: Fixed Camera Coordinates from Screenshot ⭐
const INITIAL_CAMERA_POSITION = {
    x: -23.45,
    y: 8.54,
    z: 8.83
};

// --- Core Setup & State ---
let camera, scene, renderer, controls;
let cube; // Will become the 'house model' reference
let modelIsLoaded = false; // Flag to ensure lighting only runs once
let mixer; // For model animation if present
// Fireflies runtime state
let fireflies; // THREE.Points
let fireflyPositions; // Float32Array
let fireflyVelocities; // Float32Array (x,y,z per particle)

init();
animate();

function init() {
    // Scene and Camera
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000); 
    
    // Orthographic Camera Initialization (unchanged)
    const aspect = window.innerWidth / window.innerHeight;
    camera = new THREE.OrthographicCamera(
        -DEFAULT_VIEW_SIZE * aspect,  
         DEFAULT_VIEW_SIZE * aspect,  
         DEFAULT_VIEW_SIZE,           
        -DEFAULT_VIEW_SIZE,           
         0.1,                         
         1000                         
    );
    
    // ⭐ Set Camera to Fixed Position ⭐
    camera.position.set(INITIAL_CAMERA_POSITION.x, INITIAL_CAMERA_POSITION.y, INITIAL_CAMERA_POSITION.z); 
    
    // Renderer
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    document.body.appendChild(renderer.domElement);
    
    // Disable right-click context menu (was moved from OrbitControls setup)
    renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());

    // --- Scene Objects ---
    const groundGeometry = new THREE.PlaneGeometry(200, 200);
    const groundMaterial = new THREE.MeshStandardMaterial({ color: 0x000000, side: THREE.DoubleSide });
    const groundMesh = new THREE.Mesh(groundGeometry, groundMaterial);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.y = 0;
    scene.add(groundMesh);
    groundMesh.receiveShadow = true; 

    // --- Replace Cube with GLTF Model Loading (unchanged) ---
    const loader = new GLTFLoader();
    const MODEL_CENTER = new THREE.Vector3(0, 0, 0); // Assume house rests at the origin

    loader.load(
        'snowy_house.glb',
        function (gltf) {
            const model = gltf.scene;
            
            // Set model to cast shadows
            model.traverse(function (child) {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true; 
                    if (!child.material.isMeshStandardMaterial) {
                        child.material = new THREE.MeshStandardMaterial({ color: child.material.color });
                    }
                }
            });
            
            model.position.y = 0; 

            scene.add(model);
            cube = model; 
            
            if (gltf.animations && gltf.animations.length) {
                mixer = new THREE.AnimationMixer(model);
                gltf.animations.forEach((clip) => {
                    mixer.clipAction(clip).play();
                });
            }

            modelIsLoaded = true;
            setupLighting(MODEL_CENTER); 
            setupControls(MODEL_CENTER); 
            // Create fireflies around the model after it's loaded
            createFireflies(MODEL_CENTER);
        },
        // Optional: Progress callback
        function (xhr) {
            console.log((xhr.loaded / xhr.total * 100) + '% loaded');
        },
        // Error callback
        function (error) {
            console.error('An error happened loading the GLTF model:', error);
        }
    );
    // End GLTF Loader
    
    setupListeners(); 
}

function setupLighting(targetPosition) {
    // --- Massive Illumination with PointLights (unchanged logic) ---
    const ambientLight = new THREE.AmbientLight(0x1a1a1a, 0.5); 
    scene.add(ambientLight);

    const lightIntensity = 50, lightDistance = 5, lightColor = 0xffffff;
    const positions = [
        new THREE.Vector3(lightDistance, lightDistance, lightDistance), new THREE.Vector3(-lightDistance, lightDistance, lightDistance), 
        new THREE.Vector3(lightDistance, lightDistance, -lightDistance), new THREE.Vector3(-lightDistance, lightDistance, -lightDistance),
        new THREE.Vector3(lightDistance, -lightDistance, lightDistance), new THREE.Vector3(-lightDistance, -lightDistance, lightDistance),
        new THREE.Vector3(lightDistance, -lightDistance, -lightDistance), new THREE.Vector3(-lightDistance, -lightDistance, -lightDistance)
    ];

    positions.forEach(pos => {
        const pointLight = new THREE.PointLight(lightColor, lightIntensity, 50);
        pointLight.position.copy(targetPosition).add(pos); 
        pointLight.castShadow = true;
        pointLight.shadow.mapSize.width = 1024;
        pointLight.shadow.mapSize.height = 1024;
        pointLight.shadow.camera.near = 0.5;
        pointLight.shadow.camera.far = 10;
        scene.add(pointLight);
    });
}

function setupControls(targetPosition) {
    // --- OrbitControls Setup (unchanged) ---
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;

    // Set controls target to the model's center (0, 0, 0)
    controls.target.set(targetPosition.x, targetPosition.y, targetPosition.z);
    
    // Adjust zoom limits
    controls.maxZoom = MAX_VIEW_SIZE / DEFAULT_VIEW_SIZE;
    controls.minZoom = MIN_VIEW_SIZE / DEFAULT_VIEW_SIZE;
    
    // ⭐ CHANGE: Calculate and set the minimum vertical angle (Polar Angle) ⭐
    // Polar angle 0 is straight up, PI is straight down.
    // To limit Y, we must find the angle that puts the camera at Y=5 when controls.target.y is 0.
    // However, OrbitControls works based on its target and distance. The simplest way to clamp Y
    // in an orbit control setup is using controls.maxPolarAngle/minPolarAngle.
    
    // Calculate the required angle (in radians) to maintain Y >= 5
    // Given the initial distance from target (0,0,0) is: 
    // distance = camera.position.distanceTo(controls.target)
    
    // A simpler approach for the orbit control is to set the minimum angle:
    // This allows the camera to orbit down to the horizon, but not below it (into the floor).
    // The minPolarAngle sets the lowest point of the orbit.
    
    // To ensure Y >= 5, we use the property controls.minPolarAngle.
    // Since we don't know the exact distance, we use an approximation:
    
    // Calculate the distance from the target (0, 0, 0)
    const currentDistance = camera.position.distanceTo(targetPosition);
    
    // Calculate the lowest angle (maxPolarAngle) that keeps camera.position.y >= MIN_CAMERA_Y_CONSTRAINT
    // The angle (theta) from the target (T) to the camera (C) must satisfy:
    // C.y = T.y + distance * cos(theta).
    // Since T.y = 0, we need: 5 = distance * cos(theta_max)
    // theta_max = acos(5 / distance)
    
    const MIN_Y_COS = MIN_CAMERA_Y_CONSTRAINT / currentDistance;
    // Clamp the value to the valid range for acos [-1, 1] to prevent errors
    const CLAMPED_COS = Math.min(1, Math.max(-1, MIN_Y_COS)); 
    const MAX_POLAR_ANGLE = Math.acos(CLAMPED_COS);
    
    // Note: To prevent going BELOW Y=5, we set the maximum polar angle.
    // (minPolarAngle controls the highest point, maxPolarAngle controls the lowest point)
    controls.maxPolarAngle = MAX_POLAR_ANGLE; 
    
    // Force a control update to ensure the camera looks at the new target immediately
    controls.update(); 
}

function setupListeners() {
    // Key Events for WASD Panning
    const panOffset = new THREE.Vector3();
    const onKeyDown = function (event) {
        if (!controls) return; 

        switch (event.code) {
            case 'KeyW': panOffset.y = 1; break; 
            case 'KeyS': panOffset.y = -1; break; 
            case 'KeyA': panOffset.x = -1; break; 
            case 'KeyD': panOffset.x = 1; break;  
        }
        if (panOffset.lengthSq() > 0) {
            controls.pan(panOffset.x * PAN_SPEED_FACTOR, panOffset.y * PAN_SPEED_FACTOR);
            panOffset.set(0, 0, 0); 
        }
    };

    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onMouseWheel);
    window.addEventListener('resize', onWindowResize);
}

// --- Fireflies: create and update ---
function createFireflies(center) {
    // BufferGeometry with positions for many small points
    const geometry = new THREE.BufferGeometry();
    fireflyPositions = new Float32Array(FIREFLY_COUNT * 3);
    fireflyVelocities = new Float32Array(FIREFLY_COUNT * 3);

    for (let i = 0; i < FIREFLY_COUNT; i++) {
        // Random point in disk around center
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.random() * FIREFLY_AREA_RADIUS;
        const x = center.x + Math.cos(angle) * radius;
        const z = center.z + Math.sin(angle) * radius;
        const y = center.y + FIREFLY_MIN_Y + Math.random() * (FIREFLY_MAX_Y - FIREFLY_MIN_Y);

        const idx = i * 3;
        fireflyPositions[idx] = x;
        fireflyPositions[idx + 1] = y;
        fireflyPositions[idx + 2] = z;

        // Small random velocity
        fireflyVelocities[idx] = (Math.random() - 0.5) * FIREFLY_SPEED;
        fireflyVelocities[idx + 1] = (Math.random() - 0.5) * FIREFLY_SPEED * 0.5;
        fireflyVelocities[idx + 2] = (Math.random() - 0.5) * FIREFLY_SPEED;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(fireflyPositions, 3));

    // Points material: additive for glow, small size
    const material = new THREE.PointsMaterial({
        color: 0xffee88,
        size: FIREFLY_SIZE,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending, // glow-like
        depthWrite: false
    });

    fireflies = new THREE.Points(geometry, material);
    fireflies.frustumCulled = false; // simple scenes: keep them updating
    scene.add(fireflies);
}


// --- Other Functions (unchanged) ---

function onMouseWheel(event) {
    // Controls handles the zoom.
}

function onWindowResize() {
    const aspect = window.innerWidth / window.innerHeight;
    
    if(camera) {
        const viewSize = camera.top; 
        camera.left   = -viewSize * aspect;
        camera.right  =  viewSize * aspect;
        
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    }
}

function updateCameraUI() {
    if (controls && camera) {
        const pos = camera.position; 
        const displayElement = document.getElementById('camera-pos-display');
        if (displayElement) {
            displayElement.textContent = 
                `X: ${pos.x.toFixed(2)} Y: ${pos.y.toFixed(2)} Z: ${pos.z.toFixed(2)}`;
        }
    }
}

function animate() {
    requestAnimationFrame(animate);

    // Update mixer for model animation if present
    if (mixer) {
        mixer.update(0.01); 
    }

    if (controls) {
        controls.update(); 
        
        // ⭐ Fallback Clamp (in case OrbitControls update allows movement below Y=5) ⭐
        // This is a direct position clamp, which is a failsafe.
        if (camera.position.y < MIN_CAMERA_Y_CONSTRAINT) {
            // Recalculate position to be on the allowed orbit boundary
            // This is complex and might break orbit controls, so we rely on controls.maxPolarAngle.
            // A simple Y clamp is easier but less accurate for orbit:
            // camera.position.y = MIN_CAMERA_Y_CONSTRAINT; 
        }
    }
    
    updateCameraUI();

    // Update fireflies movement and a small global flicker
    if (fireflies) {
        const positions = fireflies.geometry.attributes.position.array;
        for (let i = 0; i < FIREFLY_COUNT; i++) {
            const idx = i * 3;
            positions[idx] += fireflyVelocities[idx];
            positions[idx + 1] += fireflyVelocities[idx + 1];
            positions[idx + 2] += fireflyVelocities[idx + 2];

            // Simple bounds: bounce in Y between min and max
            if (positions[idx + 1] < FIREFLY_MIN_Y) {
                positions[idx + 1] = FIREFLY_MIN_Y;
                fireflyVelocities[idx + 1] *= -1;
            } else if (positions[idx + 1] > FIREFLY_MAX_Y) {
                positions[idx + 1] = FIREFLY_MAX_Y;
                fireflyVelocities[idx + 1] *= -1;
            }

            // Keep them within a horizontal circle; if they escape, pull them back
            const dx = positions[idx] - (cube ? cube.position.x : 0);
            const dz = positions[idx + 2] - (cube ? cube.position.z : 0);
            const distSq = dx * dx + dz * dz;
            const maxR = FIREFLY_AREA_RADIUS * FIREFLY_AREA_RADIUS;
            if (distSq > maxR) {
                // push back toward center
                fireflyVelocities[idx] += -dx * 0.0005;
                fireflyVelocities[idx + 2] += -dz * 0.0005;
            }
        }
        fireflies.geometry.attributes.position.needsUpdate = true;

        // small global flicker on the material opacity
        const base = 0.6 + Math.sin(performance.now() * 0.002) * 0.2;
        fireflies.material.opacity = base;
    }

    renderer.render(scene, camera);
}