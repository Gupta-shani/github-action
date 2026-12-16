import express from 'express';

const app = express();
const PORT = 5000


app.lesten(PORT,()=>{
  console.log("App is listening on : ", PORT)
})
