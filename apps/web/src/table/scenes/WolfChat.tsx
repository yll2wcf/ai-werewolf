import { PawPrint } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { useTable } from '../../store/table';
import { Avatar } from '../Pieces';
import { NightSteps } from './NightStep';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function WolfChatScene({ event, game, scene }: SceneProps<'wolf_chat'>) {
  const chats = useTable((state) => state.wolfChat);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [chats.length]);
  return <div className="night-action">
    <NightSteps roles={game.board.roles} active="wolf" /><SceneTitle title="狼队夜聊" titleBefore={<><PawPrint size={19} />第 {event.round} 轮</>} />
    <div className="wolf-chat-list" ref={scroll}>{chats.map((chat) => {
      const seat = game.seats.find((entry) => entry.seat === chat.seat);
      return <motion.div key={chat.seq} className="wolf-chat" initial={scene.animate && chat.seq === event.seq ? { x: -12, opacity: 0 } : false}
        animate={{ x: 0, opacity: 1 }}><Avatar seat={seat} /><div className="panel"><h3>{chat.seat} 号 · {seat?.name}</h3><p>{chat.text}</p></div></motion.div>;
    })}</div>
  </div>;
}
