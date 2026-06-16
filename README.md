# Simple chat application written in Python with Flask framework.

## Getting started:

Initialize virtual environment:
```sh
python -m venv .venv
source .venv/bin/activate
```

Install needed Python libraries in your virtual environvent:
```sh
pip install -r requirements.txt
```

Start the app from your virtual environment:
```sh
python app.py
```

## Using the AnonChat app

Open your browser and access AnonChat:
http://localhost:5000

You can also use your IP address instead of localhost or if you have configured domain name, use that instead.

You can open the app in multiple browser tabs and from multiple devices, just make sure they can all access the device that the app is running on (all devices must be on the same local network or the app must be exposed to the internet by port forwarding or deploying on a Server).

To open new chat just type in random chat room name and share it with another person you want to chat with. All chat rooms are encrypted and separate from each other. Chat history is kept in database so you can access it again when you enter the same chat room.