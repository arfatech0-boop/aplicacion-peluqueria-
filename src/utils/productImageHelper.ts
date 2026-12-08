import { Product } from '../types';

const KEYWORD_IMAGES: { keywords: string[]; url: string }[] = [
  {
    keywords: ['chizito', 'snack', 'papa', 'papas', 'dorito', 'maní', 'mani', 'palito', 'nachos'],
    url: 'https://images.unsplash.com/photo-1566478989037-eec170784d0b?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['alfajor', 'golosina', 'chocolate', 'bombon', 'bombón', 'caramelo', 'chupetin', 'turron', 'turrón'],
    url: 'https://images.unsplash.com/photo-1549007994-cb92caebd54b?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['galletita', 'cookie', 'oreo', 'bizcocho', 'oblea'],
    url: 'https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['lapicera', 'boligrafo', 'bolígrafo', 'cuaderno', 'libreria', 'librería', 'marcador', 'resaltador', 'papel', 'carpeta'],
    url: 'https://images.unsplash.com/photo-1583485088034-697b5bc54ccd?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['coca', 'gaseosa', 'pepsi', 'sprite', 'fanta', 'soda', 'refresco'],
    url: 'https://images.unsplash.com/photo-1622483767028-3f66f32aef97?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['energizante', 'speed', 'red bull', 'monster', 'lata'],
    url: 'https://images.unsplash.com/photo-1622543925917-763c34d1a86e?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['agua', 'mineral', 'jugo', 'bebida'],
    url: 'https://images.unsplash.com/photo-1548839140-29a749e1cf4d?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['cerveza', 'birra', 'ipa', 'quilmes', 'heineken'],
    url: 'https://images.unsplash.com/photo-1535958636474-b021ee887b13?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['vino', 'malbec', 'fernet', 'aperitivo', 'champagne'],
    url: 'https://images.unsplash.com/photo-1510812431401-41d2bd2722f3?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['yerba', 'mate', 'termo', 'stanley', 'lumilagro'],
    url: 'https://images.unsplash.com/photo-1577968897966-3d4325b36b61?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['cafe', 'café', 'te ', 'té ', 'capuccino', 'nescafe'],
    url: 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['pan', 'factura', 'medialuna', 'panaderia', 'panadería', 'torta', 'empanada'],
    url: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['carne', 'asado', 'milanesa', 'pollo', 'vacio', 'vacío', 'bife', 'carniceria', 'carnicería'],
    url: 'https://images.unsplash.com/photo-1607623814075-e51df1bdc82f?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['queso', 'jamon', 'jamón', 'fiambre', 'salame', 'leche', 'yogur', 'manteca', 'lacteo', 'lácteo'],
    url: 'https://images.unsplash.com/photo-1486297678162-eb2a19b0a32d?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['fruta', 'verdura', 'tomate', 'manzana', 'banana', 'lechuga', 'naranja'],
    url: 'https://images.unsplash.com/photo-1610832958506-aa56368176cf?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['auricular', 'bluetooth', 'electronica', 'electrónica', 'cargador', 'cable', 'usb', 'parlante', 'celular'],
    url: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['limpieza', 'lavandina', 'detergente', 'jabon', 'jabón', 'shampoo', 'perfumeria', 'perfumería'],
    url: 'https://images.unsplash.com/photo-1585421514738-01798e348b17?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['remera', 'jean', 'pantalon', 'pantalón', 'zapatilla', 'campera', 'buzo', 'indumentaria', 'ropa'],
    url: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['cemento', 'pintura', 'taladro', 'herramienta', 'ferreteria', 'ferretería', 'tornillo', 'cal ', 'ladrillo'],
    url: 'https://images.unsplash.com/photo-1504148455328-c376907d081c?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['almacen', 'almacén', 'arroz', 'fideo', 'aceite', 'azucar', 'azúcar', 'harina'],
    url: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=300&q=80'
  },
  {
    keywords: ['bazar', 'hogar', 'taza', 'vaso', 'plato', 'regaleria', 'regalería'],
    url: 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=300&q=80'
  }
];

const DEFAULT_PRODUCT_IMAGE =
  'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=300&q=80';

/**
 * Returns the product's explicit imageUrl if configured, or automatically selects
 * a matching visual thumbnail based on the product name, description, and category.
 */
export function getProductImageUrl(product: Pick<Product, 'imageUrl' | 'name' | 'category' | 'description'>): string {
  if (product.imageUrl && product.imageUrl.trim().length > 0) {
    return product.imageUrl;
  }

  const haystack = `${product.name || ''} ${product.description || ''} ${product.category || ''}`.toLowerCase();
  for (const entry of KEYWORD_IMAGES) {
    if (entry.keywords.some(kw => haystack.includes(kw))) {
      return entry.url;
    }
  }

  return DEFAULT_PRODUCT_IMAGE;
}
