import { useEffect, useRef, useState } from 'react';
import ActionLink from './ActionLink';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import TextField from '@mui/material/TextField';
import Tooltip from "@mui/material/Tooltip";
import CloseIcon from '@mui/icons-material/Close';
import StopIcon from '@mui/icons-material/Stop';
import AttachIcon from '@mui/icons-material/AttachFile';
import SmallIconButton from './SmallIconButton';
import { calculateSize } from '../utils';

function InputBar({sendMsg, stopGen, stopEdit, goToEdit, generating, canAttach, edition}) {
    const [promptText, setPromptText] = useState("");
    const [attachments, setAttachments] = useState([]);
    const input = useRef();

    async function sendMessage() {
        if (promptText != "" || attachments.length > 0) {
            let attachs = [];
            if (attachments.length > 0)
                attachs = [{ attachments: await convertAttachments(attachments) }];
                
            sendMsg(promptText, ...attachs);
            setPromptText("");
            setAttachments([]);
        }
    }

    async function sendFakeMessage() {
        let attachs = {};
        if (attachments.length > 0)
            attachs = { attachments: await convertAttachments(attachments) };
        
        sendMsg(promptText, {
            fake: true,
            text: promptText,
            ...attachs
        });
        setPromptText("");
        setAttachments([]);
    }

    function attachFiles() {
        let inp = document.createElement("input");
        inp.type = "file";
        inp.multiple = true;
        inp.accept = getAcceptedTypes();
        inp.onchange = () => {
            let files = Array.from(inp.files)
                .filter(f => f.type.startsWith("text/") || f.type.endsWith("json") ||
                             f.type.startsWith("image/") || f.type.startsWith("audio/"));
            
            setAttachments([...attachments, ...files]);
        };
        inp.click();
    }

    function getAcceptedTypes() {
        let types = [];
        if (canAttach.includes("text")) {
            types.push("text/plain");
            types.push("text/html");
            types.push("text/css");
            types.push("text/javascript");
            types.push("text/csv");
            types.push("text/calendar");
            types.push("text/markdown");
            types.push(".xml");
            types.push(".json");
        }
        if (canAttach.includes("image"))
            types.push("image/*");
        if (canAttach.includes("audio"))
            types.push("audio/*");

        return types.join(",");
    }

    async function convertAttachments() {
        return Promise.all(Array.from(attachments).map(async file => {
            let media = file.type, kind;
            if (media.startsWith("text/") || media.endsWith("json"))
                kind = "text";
            if (media.startsWith("image/"))
                kind = "image";
            if (media.startsWith("audio/"))
                kind = "audio";

            let data = await new Promise((res, rej) => {
                let reader = new FileReader();
                reader.onerror = rej;

                if (kind == "text") {
                    reader.onload = () => res(reader.result);
                    reader.readAsText(file);
                    return;
                }
                
                reader.onload = () => {
                    let b64 = reader.result.slice(reader.result.indexOf(";"));
                    res("data:" + file.type + b64);
                }
                reader.readAsDataURL(file);
            });
            
            return {
                kind,
                type: file.type,
                name: file.name,
                size: file.size,
                data
            }
        }))
    }

    function handleKeyDown(evt) {
        if (!evt.shiftKey && evt.key == "Enter") {
            evt.preventDefault();
            if (!evt.ctrlKey) {
                sendMessage();
            }
            else if (location.hostname == "localhost") {
                sendFakeMessage();
            }
        }
    }

    const iconBtn = generating ? (
        <Tooltip title="Detener">
            <IconButton onClick={stopGen}>
                <StopIcon/>
            </IconButton>
        </Tooltip>
    ) : (<></>)

    const editingBar = edition != null ? (
        <div id='editing-bar'>
            <p><ActionLink action={goToEdit}>Editando mensaje</ActionLink></p>
            <SmallIconButton
                title="Dejar de editar"
                onClick={stopEdit}
                icon={CloseIcon}/>
        </div>
    ) : (<></>);

    const attachmentBar = attachments.length > 0 ? (
        <div id='attachment-bar'>
            <p>Adjuntos</p>
            {attachments.map((file, i) => <p key={i}>
                {file.name} ({calculateSize(file.size)})
                <SmallIconButton
                    title="Quitar"
                    onClick={() => setAttachments(attachments.filter((_, i2) => i2 != i))}
                    icon={CloseIcon}/>
            </p>)}
        </div>
    ) : (<></>);

    useEffect(() => {
        if (edition != null) {
            setPromptText(edition.text);
            input.current.focus();
        }
    }, [edition]);

    return (
        <div id='bottom-bar'>
            {editingBar}
            {attachmentBar}
            <div id='input-bar'>
                <TextField
                    variant='outlined'
                    size='small'
                    label="Mensaje"
                    value={promptText}
                    inputRef={input}
                    onChange={e => setPromptText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    disabled={generating}
                    multiline />
                <Tooltip title="Adjuntar">
                    <IconButton
                        onClick={attachFiles}
                        loading={generating}>
                        <AttachIcon/>
                    </IconButton>
                </Tooltip>
                <Button 
                    variant='contained' 
                    onClick={sendMessage}
                    loading={generating}>Enviar</Button>
                {location.hostname == "localhost" ? <Button 
                    variant='outlined' 
                    onClick={sendFakeMessage}
                    loading={generating}>Test</Button> : null}
                {iconBtn}
            </div>
        </div>
    );
}

export default InputBar;