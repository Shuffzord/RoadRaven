const a="1.0",e="Node Checks",t=[{id:"not-started",label:"Not Started"},{id:"in-progress",label:"In Progress"},{id:"completed",label:"Completed"},{id:"blocked",label:"Blocked"}],s=[{id:"goal",label:"Goal"},{id:"task",label:"Task"}],n=[{id:"30000000-0000-4000-8000-000000000001",title:"Start here: save this in a git project",status:"not-started",type:"goal",notes:`A node can carry a **check**. An agent's "done" is refused until the check has passed for the current commit, and the card names that commit.

## First: save this in a git project

A check runs in a project, so right now the cards say **Check cannot run**. A new, empty project is the easiest:

\`\`\`bash
mkdir try-checks
cd try-checks
git init
git commit --allow-empty -m "Start"
\`\`\`

Choose **File > Save As** and save this roadmap in that folder. A project of your own works too: save it in the top folder, and commit your open changes first, because a check needs everything to be committed. The roadmap file itself does not count.

Then go through the tasks in order. Each one says what to do and what you will see. They need only \`git\`, and the only file you make is \`hello-checks.txt\`.

A green node means that its check passed, at that commit. It is as good as the check behind it.`,children:[{id:"30000000-0000-4000-8000-000000000002",title:"1. Say hello",status:"not-started",type:"task",check:{run:["git","grep","-q","hello","--","hello-checks.txt"]},notes:`The check of this task asks git for the word *hello* in \`hello-checks.txt\`. Yours would run your tests.

1. Right-click the card and choose **Change Status**, **In Progress**. The card says **Check needs your OK**.
2. Click the card, and in the **Check** section of this panel press **Allow…**. You see the exact command. You are asked once for each command.
3. Press **Run check**. It fails: there is no such file yet.
4. Ask your agent to set this task to done. It is refused, and told why.
5. In the project's top folder, make the file and commit it:

\`\`\`bash
echo hello > hello-checks.txt
git add hello-checks.txt
git commit -m "Say hello"
\`\`\`

6. Press **Run check** again, then set the task to **Completed**. The card says **Proven at** and the commit.

Go on with task 2 and keep an eye on this card. When the project changes, it says **Proof is old**, until its check has passed again.

You can overrule a check: set a task to done yourself, and the app asks you first. The card then says **Accepted by you**.`},{id:"30000000-0000-4000-8000-000000000003",title:"2. Keep the file as it is",status:"not-started",type:"task",check:{run:["git","grep","-q","hello","--","hello-checks.txt"],files:{unchanged:["hello-checks.txt"]}},notes:`This check also watches a file that must stay as it is once work has started. In your project that would be the tests an agent has to pass.

1. Finish task 1 first. What must not change is counted from the moment this task starts.
2. Set this task to **In Progress**.
3. Change the file and commit it:

\`\`\`bash
echo hello again > hello-checks.txt
git commit -am "Change the file"
\`\`\`

4. Click the card and press **Run check**. The word is still there, and the check fails all the same: it names the file that changed.
5. Put the old text back, commit, and run it again. It passes:

\`\`\`bash
echo hello > hello-checks.txt
git commit -am "Put it back"
\`\`\``},{id:"30000000-0000-4000-8000-000000000004",title:"3. A task without a check",status:"completed",type:"task",notes:"Nothing stands behind this one: somebody said it is done. In a roadmap that uses checks, the card says so: **Done, not checked**."}]}],o={version:"1.0",title:e,statusConfig:t,typeConfig:s,nodes:n};export{o as default,n as nodes,t as statusConfig,e as title,s as typeConfig,a as version};
