
AFRAME.registerComponent('left-stick-move', {
  schema: { speed: {type: 'number', default: 3} }, // meters/second

  init () {
    console.log(this.el.components['movement-controls']);
  },

});