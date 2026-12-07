import React, { useState } from 'react';
import { 
  Lock, 
  User, 
  ArrowRight, 
  Eye,
  EyeOff,
  Store,
  ShieldCheck
} from 'lucide-react';
import { AppState, SystemUser } from '../types';
import { DataService } from '../services/dataService';

interface LoginViewProps {
  appState: AppState;
  onLogin: (user: SystemUser, storeId: string) => void;
  onCreateStore?: any;
}

export const LoginView: React.FC<LoginViewProps> = ({ onLogin }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!username.trim()) {
      setErrorMessage('Por favor ingrese su usuario o correo.');
      return;
    }

    setIsLoading(true);
    try {
      const result = await DataService.login(username, password);
      if (!result.success || !result.user) {
        setErrorMessage(result.error || 'Usuario o contraseña incorrectos.');
        return;
      }

      onLogin(result.user, result.user.storeId || `store-${result.user.id}`);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Error al conectar con el servidor.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070A12] bg-grid-pattern text-slate-100 flex flex-col justify-between selection:bg-indigo-500 selection:text-white font-sans relative overflow-hidden">
      {/* Subtle Ambient Glow Gradients */}
      <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[680px] h-[360px] bg-indigo-600/20 rounded-full blur-[130px] pointer-events-none" />
      <div className="absolute -bottom-32 -right-20 w-[420px] h-[420px] bg-emerald-600/10 rounded-full blur-[130px] pointer-events-none" />

      {/* Main Form Box Container */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 z-10 my-6">
        <div className="max-w-[420px] w-full glass-dark rounded-3xl p-7 sm:p-9 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] space-y-6">
          {/* Brand Emblem & Title */}
          <div className="text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 mx-auto flex items-center justify-center shadow-lg shadow-indigo-500/30 ring-1 ring-white/20">
              <Store className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-white">
                ArFaTech <span className="text-indigo-400">Pro</span>
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Plataforma Integral de Gestión Comercial & POS
              </p>
            </div>
          </div>

          {errorMessage && (
            <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 text-rose-300 rounded-xl text-xs font-medium flex items-center space-x-2.5">
              <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse flex-shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            {/* Username Input */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Usuario o Correo
              </label>
              <div className="relative group">
                <User className="w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  placeholder="Ej: admin o correo@comercio.com"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-white/[0.04] border border-white/[0.08] hover:border-white/[0.15] rounded-xl text-white text-sm font-medium placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/70 focus:bg-white/[0.06] focus:ring-4 focus:ring-indigo-500/15 transition-all"
                />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Contraseña
              </label>
              <div className="relative group">
                <Lock className="w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full pl-10 pr-11 py-3 bg-white/[0.04] border border-white/[0.08] hover:border-white/[0.15] rounded-xl text-white text-sm font-medium placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/70 focus:bg-white/[0.06] focus:ring-4 focus:ring-indigo-500/15 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-2 py-3.5 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-60 text-white font-bold rounded-xl shadow-lg shadow-indigo-600/25 transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider cursor-pointer active:scale-[0.99]"
            >
              <span>{isLoading ? 'Verificando acceso...' : 'Ingresar al Comercio'}</span>
              {!isLoading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <div className="pt-4 border-t border-white/[0.06] flex items-center justify-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>Conexión cifrada · Entorno comercial aislado</span>
          </div>
        </div>
      </main>

      {/* Clean Commercial Footer */}
      <footer className="py-4 text-center text-[11px] text-slate-500 z-10 border-t border-white/[0.05] bg-black/20">
        ArFaTech &copy; 2026 · Sistema de Gestión Comercial & Punto de Venta
      </footer>
    </div>
  );
};
