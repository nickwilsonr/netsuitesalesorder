declare namespace ns {
  interface Request {
    params?: { [key: string]: string };
    body?: any;
  }

  interface Response {
    status: number;
    body: any;
  }
}

export = ns;
