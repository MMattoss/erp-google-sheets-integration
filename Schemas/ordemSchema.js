const mongoose = require("mongoose")

const ordemSchema = new mongoose.Schema({
    idOrdem: {
      type: Number,
      unique: true
    }
  })


module.exports = ordemSchema