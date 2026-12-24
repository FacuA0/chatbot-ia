import Modal from '@mui/material/Modal';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import CloseIcon from '@mui/icons-material/Close';
import Tooltip from '@mui/material/Tooltip';

const boxStyle = {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: 480,
    maxWidth: 'calc(100% - 24px)',
    boxSizing: 'border-box',
    bgcolor: 'background.paper',
    border: '0px',
    borderRadius: "12px",
    boxShadow: 24,
    p: 3,
};

function ModalBox({open, onClose, id, title, children}) {
    return <Modal
        open={open}
        onClose={onClose}
        slotProps={{root: {id}}}
        aria-labelledby={id + "-title"}
        disableScrollLock={true}>
        <Box sx={boxStyle}>
            <div className="modal-header">
                <h4 id={id + "-title"}>
                    {title}
                </h4>
                <Tooltip title="Cerrar">
                    <IconButton onClick={onClose} size='small'>
                        <CloseIcon/>
                    </IconButton>
                </Tooltip>
            </div>
            {children}
        </Box>
    </Modal>;
}

export default ModalBox;