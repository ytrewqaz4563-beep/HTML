let btn = document.getElementById("colorChange");
let bottle = document.getElementById("bottle");
let holder = document.getElementById("holder");
let container = document.getElementById("container");

// Fun liquid colors!
let colors = ["#00a2ff", "#00ffaa", "#ff0055"]; 
let a = 0;
let degrees = 0;

btn.addEventListener("click", function(){
    let nextColor = colors[a % colors.length];
    
    // Change the bottle frame and cap to match
    holder.style.backgroundColor = nextColor;
    bottle.style.borderColor = nextColor;
    
    // Optional: Grab the water element and change the fluid color too!
    document.getElementById("water").style.backgroundColor = nextColor;
    
    a++;

    // Spin the whole container
    degrees += 360;
    container.style.transform = "rotate(" + degrees + "deg)";
});