import React, { useState, useEffect } from "react";
import ForgeReconciler, {
  Text
} from "@forge/react";
import {
  Global,
  Sidebar,
  LinkMenuItem,
  ExpandableMenuItem,
  Main
} from "@forge/react/global";
import { invoke } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);

  useEffect(() => {
    invoke('getText', { example: 'my-invoke-variable' }).then(setData);
  }, []);

  return (
    <Global>
      <Sidebar>
        <LinkMenuItem label="Home" href="home" />
        <ExpandableMenuItem label="Expand menu">
          <LinkMenuItem label="Link Menu 1" href="expand/link-menu-1" />
          <LinkMenuItem label="Link Menu 2" href="expand/link-menu-2" />
        </ExpandableMenuItem>
      </Sidebar>
      <Main>
        <Text>Hello world!</Text>
        <Text>{data ? data : 'Loading...'}</Text>
      </Main>
    </Global>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
