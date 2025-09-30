// mark that we're running the local server so restlet can prefer console logging over tracer
process.env.LOCAL_SERVER = process.env.LOCAL_SERVER || '1';
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const express = require('express');
const bodyParser = require('body-parser');
const restletModule = require('../src/restlet');
const restletHandler = restletModule && restletModule.default ? restletModule.default : restletModule;

const app = express();
app.use(bodyParser.json());

app.post('/restlet/post', async (req: any, res: any) => {
  try {
    const result = await restletHandler.post({ headers: req.headers, body: req.body });
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('Error handling request', err);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

const port = process.env.PORT ? Number(process.env.PORT) : 3000;
app.listen(port, () => {
  const url = `http://localhost:${port}/restlet/post`;
  console.log(`Local RESTlet server listening at ${url}`);
});
