// This code is only for test auto linter    
import express from 'express';
const app = express();
const PORT = 5000

app.get('/health', (req, res) => {
  res.send("i am fine brother")
})
app.listen(PORT, () => {
  console.log("App is listening on : ", PORT)
})
