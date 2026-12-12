const mongoose = require("mongoose")

const vendaSchema = new mongoose.Schema({
  idVenda: {
    type: Number,
    unique: true
  }
})

module.exports = vendaSchema