/* DM3014 Interactive Devices, Ashley Hi 2026
 * Week 4 - Play Environments
 * Platformer Exercise
*/

let player = { x: 50, y: 0, vy: 0, w: 30, h: 30 };
let gravity = 0.4;
let ground = 350;
let speed = 30;
let platform = { x: 300, y: 220, w: 140, h: 16 };


function setup() {
  createCanvas(600, 400);
  frameRate(80);
}

function draw() {
  background(0,5);  
  //colour change
  /*let deepColor = { r: 10, g: 10, b: 40 };
  let highColor = { r: 200, g: 150, b: 90 };
  let t = constrain(map(player.y, 0, ground, 0, 1), 0, 1);
  let bg = lerpColor(color(highColor.r, highColor.g, highColor.b),color(deepColor.r, deepColor.g, deepColor.b),t);
  background(bg); */
  

  
  let animSpeed = 0.1;  
  let x1 = cos(frameCount * animSpeed) * 25;
  let landingOnPlatform = player.x + player.w > platform.x &&player.x < platform.x + platform.w &&player.y + player.h > platform.y &&player.y + player.h < platform.y + platform.h + 10 &&player.vy >= 0; 

 if (landingOnPlatform) {
    player.y = platform.y - player.h;
    player.vy = 0;
  }

  // gravity
  player.vy += gravity;
  player.y += player.vy;

  // ground collision
  if (player.y + player.h > ground) {
    player.y = ground - player.h;
    player.vy = 0;
  }

  // draw environment
  fill(60);
  rect(0, ground, width, height - ground); // the "floor" is just a rule + a rectangle

  // draw player
  fill(240, 90, 60);
  rect(player.x + x1, player.y, player.w, player.h);

  //draw platform
  fill(90);
  rect(platform.x, platform.y, platform.w, platform.h);

}

function keyPressed() {
  if (key === ' ' && player.y + player.h >= ground) {
    player.vy = -12; // jump
  }
  if (keyIsDown(LEFT_ARROW)) {
    player.x -= speed; //leftmove
  }
  if (keyIsDown(RIGHT_ARROW)) {
    player.x += speed; //rightmove
  }
  player.x = constrain(player.x, 0, width - player.w);
}

function keyReleased() {
  
}