import { Link } from 'react-router-dom'
import { ARTWORK_CATEGORIES } from '../utils/artwork'

export default function Footer(){
  return (
    <footer className="footer">
      <div className="footer-content">
        <nav className="footer-nav" aria-label="Footer navigation">
          <Link to={`/artwork/${ARTWORK_CATEGORIES.originals}`}>Originals</Link>
          <Link to={`/artwork/${ARTWORK_CATEGORIES.limitedEditionPrints}`}>Limited Edition Prints</Link>
          <Link to={`/artwork/${ARTWORK_CATEGORIES.openEditionPrints}`}>Open Edition Prints</Link>
          <Link to="/about">About Wendy Zhang</Link>
          <Link to="/shipping">Shipping</Link>
          <Link to="/contact">Contact</Link>
          <a href="mailto:linghuxiaolhx@gmail.com" className="social-link email" aria-label="Email linghux">
              <i className="fas fa-envelope" aria-hidden="true"></i>
          </a>
          <a href="https://www.instagram.com/linghux_art" className="social-link instagram" target="_blank" rel="noopener noreferrer" aria-label="Follow linghux on Instagram">
              <i className="fab fa-instagram" aria-hidden="true"></i>
          </a>
          <a href="https://www.youtube.com/@linghux" className="social-link youtube" target="_blank" rel="noopener noreferrer" aria-label="Visit linghux on YouTube">
              <i className="fab fa-youtube" aria-hidden="true"></i>
          </a>
           <a href="https://www.tiktok.com/@linghux.art" className="social-link tiktok" target="_blank" rel="noopener noreferrer" aria-label="Visit linghux on TikTok">
              <i className="fab fa-tiktok" aria-hidden="true"></i>
          </a>
        </nav>
        <p>&copy; 2026 linghux - Wendy Zhang</p>
      </div>
    </footer>
  )
}
