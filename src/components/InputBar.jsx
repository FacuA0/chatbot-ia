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
    const area = useRef();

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
        inp.onchange = () => handleAttach(inp.files);
        inp.click();
    }

    function getAcceptedTypes() {
        let types = [];
        if (canAttach.includes("text")) {
            // text/* doesn't exist, each type has to be added manually.
            types.push("text/plain");
            types.push("text/html");
            types.push("text/css");
            types.push("text/csv");
            types.push("text/calendar");
            types.push("text/markdown");
            types.push(".js", ".mjs");
            types.push(".xml");
            types.push(".json");
        }
        if (canAttach.includes("image"))
            types.push("image/*");
        if (canAttach.includes("audio"))
            types.push("audio/*");

        return types.join(",");
    }

    async function convertAttachments(attachs) {
        return Promise.all(attachs.map(async file => {
            let media = file.type, kind;
            if (media.startsWith("text/") || media.endsWith("json") || 
                media.endsWith("xml") || media.endsWith("javascript"))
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

    function getAttachmentsFromEdit(attachs) {
        return attachs.map(at => {
            let data = at.data;
            if (at.kind != "text") {
                let b64 = at.data.slice(at.data.indexOf(",") + 1);
                data = Uint8Array.from(atob(b64), c => c.codePointAt(0));
            }

            return new File([data], at.name, {type: at.type});
        });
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

    function handleAttach(files) {
        let newFiles = Array.from(files)
            .filter(f => f.type.startsWith("text/") || f.type.endsWith("json") || f.type.endsWith("javascript") ||
                    f.type.startsWith("image/") || f.type.startsWith("audio/"));
        
        setAttachments([...attachments, ...newFiles]);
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
            <ActionLink action={() => setAttachments([])}>Limpiar adjuntos</ActionLink>
            <div id='attachments'>
                {attachments.map((file, i) => <div key={i}>
                    <div className="info">
                        <span>{file.name}</span>
                        <span>{calculateSize(file.size)}</span>
                    </div>
                    <SmallIconButton
                        title="Quitar"
                        onClick={() => setAttachments(attachments.filter((_, i2) => i2 != i))}
                        icon={CloseIcon}/>
                </div>)}
            </div>
        </div>
    ) : (<></>);

    useEffect(() => {
        area.current.style.position = "relative";
        area.current.ondragover = e => {
            e.preventDefault(); // restrict to files only
            area.current.classList.add("dragging");
        };
        area.current.ondragleave = e => {
            if (!area.current.contains(e.relatedTarget)) {
                area.current.classList.remove("dragging");
            }
        };
        area.current.ondrop = e => {
            e.preventDefault();
            area.current.classList.remove("dragging");

            if (e.dataTransfer.files.length > 0) {
                handleAttach(e.dataTransfer.files);
            }
        };
    }, [attachments]);

    useEffect(() => {
        if (edition != null) {
            setPromptText(edition.text);
            if (edition.attachments)
                setAttachments(getAttachmentsFromEdit(edition.attachments));

            input.current.focus();
        }
    }, [edition]);

    return (
        <div id='bottom-bar' ref={area}>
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
                    multiline
                    maxRows={8} />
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