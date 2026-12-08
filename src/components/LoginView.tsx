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
    <div
      className="min-h-screen text-slate-800 flex flex-col justify-between selection:bg-indigo-500 selection:text-white font-sans relative overflow-hidden"
      style={{
        backgroundColor: '#eaf2fb',
        backgroundImage:
          'radial-gradient(at 20% 15%, rgba(147, 197, 253, 0.45) 0px, transparent 55%), radial-gradient(at 85% 85%, rgba(153, 246, 228, 0.35) 0px, transparent 50%), linear-gradient(160deg, #eff6ff 0%, #e1eefc 50%, #dbeafe 100%)'
      }}
    >
      {/* Subtle Light Grid Overlay */}
      <div
        className="absolute inset-0 pointer-events-none opacity-45"
        style={{
          backgroundSize: '32px 32px',
          backgroundImage:
            'linear-gradient(to right, rgba(59, 130, 246, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(59, 130, 246, 0.06) 1px, transparent 1px)'
        }}
      />

      {/* Main Form Box Container */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 z-10 my-6">
        <div className="max-w-[420px] w-full bg-white/95 backdrop-blur-md border border-blue-100/90 rounded-3xl p-7 sm:p-9 shadow-[0_20px_55px_-15px_rgba(30,58,138,0.16)] space-y-6">
          {/* Brand Emblem & Title */}
          <div className="text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-600 mx-auto flex items-center justify-center shadow-lg shadow-indigo-500/25 ring-1 ring-white/40">
              <Store className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                Gestión <span className="text-indigo-600">Comercio</span>
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Plataforma Integral de Gestión Comercial & POS
              </p>
            </div>
          </div>

          {errorMessage && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-medium flex items-center space-x-2.5">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse flex-shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            {/* Username Input */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Usuario o Correo
              </label>
              <div className="relative group">
                <User className="w-4 h-4 text-slate-400 group-focus-within:text-indigo-600 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  placeholder="Ej: admin o correo@comercio.com"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50/70 border border-slate-200 hover:border-slate-300 rounded-xl text-slate-900 text-sm font-medium placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all"
                />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Contraseña
              </label>
              <div className="relative group">
                <Lock className="w-4 h-4 text-slate-400 group-focus-within:text-indigo-600 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full pl-10 pr-11 py-3 bg-slate-50/70 border border-slate-200 hover:border-slate-300 rounded-xl text-slate-900 text-sm font-medium placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-2 py-3.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-60 text-white font-bold rounded-xl shadow-lg shadow-indigo-600/20 transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider cursor-pointer active:scale-[0.99]"
            >
              <span>{isLoading ? 'Verificando acceso...' : 'Ingresar al Comercio'}</span>
              {!isLoading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Conexión cifrada · Entorno comercial aislado</span>
          </div>
        </div>
      </main>

      {/* Clean Commercial Footer */}
      <footer className="py-4 text-center text-[11px] text-slate-500 z-10 border-t border-blue-200/50 bg-white/40 backdrop-blur-xs">
        Gestión Comercio &copy; 2026 · Sistema de Gestión Comercial & Punto de Venta
      </footer>
    </div>
  );
};
