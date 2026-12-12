// 账户头像：有照片用照片，没有就是圆底与名字首字
export default function Avatar({ account, size = 36, className = '' }) {
  if (!account) return null;
  const legacyDefault = account.id === 'default' && account.name === '我' && account.color === '#9a6f2a';
  const style = { width: size, height: size, fontSize: Math.round(size * .46), '--av': legacyDefault || !account.color ? '#255798' : account.color };
  return (
    <span className={`avatar ${className}`} style={style} aria-hidden="true">
      {account.avatar ? <img src={account.avatar} alt="" /> : <span className="serif">{[...(account.name || '读')][0]}</span>}
    </span>
  );
}
